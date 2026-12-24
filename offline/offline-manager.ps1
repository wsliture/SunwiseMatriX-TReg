param(
  [Parameter(Mandatory=$true)] [ValidateSet("install","start","stop","status","logs","compose","upgrade","uninstall")] [string]$Action,
  [Parameter(ValueFromRemainingArguments=$true)] [string[]]$Arguments
)
$ErrorActionPreference = "Stop"

function Get-Sha256([string]$Path) {
  $Stream = [IO.File]::OpenRead($Path)
  $Hash = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($Hash.ComputeHash($Stream)).Replace("-", "").ToLowerInvariant() }
  finally { $Hash.Dispose(); $Stream.Dispose() }
}

$Base = $PSScriptRoot

function Invoke-Docker([string[]]$CommandArgs) {
  & docker @CommandArgs
  if ($LASTEXITCODE -ne 0) { throw "Docker command failed (exit $LASTEXITCODE): $($CommandArgs -join ' ')" }
}
function Invoke-Compose([string]$Directory, [string[]]$CommandArgs) {
  Invoke-Docker (@("compose","--project-directory",$Directory,"-f",(Join-Path $Directory "docker-compose.yml")) + $CommandArgs)
}
function Get-Platform([string]$Directory) {
  $Metadata = Join-Path $Directory "bundle-platform"
  if (Test-Path -LiteralPath $Metadata) {
    $Arch = (Get-Content -LiteralPath $Metadata -Raw).Trim()
  } else {
    $Config = Get-Content -LiteralPath (Join-Path $Directory "docker-compose.yml") -Raw
    if ($Config -match 'requirements-manager-postgres:(arm64|amd64)') { $Arch = $Matches[1] }
    else { throw "Cannot identify deployment architecture: $Directory" }
  }
  if ($Arch -notin @("arm64","amd64")) { throw "Unsupported architecture: $Arch" }
  return $Arch
}
function Get-ImageArchive([string]$Directory, [string]$Arch) {
  $Path = Join-Path $Directory "SunwiseMatriX-TReg-$Arch-images.tar"
  if ($Arch -eq "arm64" -and -not (Test-Path -LiteralPath $Path)) {
    $Path = Join-Path $Directory "requirements-manager-arm64-images.tar"
  }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Image archive missing: $Path" }
  return $Path
}
function Assert-Engine([string]$Arch) {
  $Engine = (Invoke-Docker @("info","--format","{{.OSType}}/{{.Architecture}}") | Out-String).Trim()
  if (($Arch -eq "arm64" -and $Engine -notin @("linux/aarch64","linux/arm64")) -or
      ($Arch -eq "amd64" -and $Engine -notin @("linux/x86_64","linux/amd64"))) {
    throw "Docker Engine architecture mismatch: $Engine (bundle: $Arch). Use Linux containers."
  }
  Invoke-Docker @("compose","version") | Out-Host
}
function Assert-Integrity([string]$Directory) {
  $Root = [IO.Path]::GetFullPath($Directory).TrimEnd([char[]]@('/','\')) + [IO.Path]::DirectorySeparatorChar
  $Count = 0
  foreach ($Line in Get-Content -LiteralPath (Join-Path $Directory "SHA256SUMS")) {
    if (-not $Line.Trim()) { continue }
    if ($Line -notmatch '^([a-fA-F0-9]{64}) [ *](.+)$') { throw "Invalid checksum manifest" }
    $Expected = $Matches[1]
    $File = [IO.Path]::GetFullPath((Join-Path $Directory $Matches[2]))
    if (-not $File.StartsWith($Root,[StringComparison]::OrdinalIgnoreCase)) { throw "Invalid checksum path" }
    if ((Get-Sha256 $File) -ne $Expected) { throw "Checksum mismatch: $File" }
    $Count++
  }
  if (-not $Count) { throw "Empty checksum manifest" }
}
function Copy-IfMissing([string]$Source, [string]$Destination) {
  if (-not (Test-Path -LiteralPath $Destination)) { Copy-Item -LiteralPath $Source -Destination $Destination }
}
function Start-Services([string]$Directory) {
  Assert-Engine (Get-Platform $Directory)
  $EnvPath = Join-Path $Directory ".env"
  if (-not (Test-Path -LiteralPath $EnvPath)) { throw "Missing .env; run install.bat first" }
  $Values = @{}
  foreach ($Line in Get-Content -LiteralPath $EnvPath) {
    if ($Line -match '^([A-Z_][A-Z0-9_]*)=(.*)$') { $Values[$Matches[1]] = $Matches[2] }
  }
  foreach ($Key in @("POSTGRES_PASSWORD","JWT_SECRET","OPENCODE_USERNAME","OPENCODE_PASSWORD","ADMIN_USERNAME","ADMIN_PASSWORD","WEB_ORIGIN")) {
    if (-not $Values[$Key] -or $Values[$Key] -match 'replace-with') { throw "Configure $Key in .env" }
  }
  if ($Values.WEB_ORIGIN -notmatch '^https?://.+:8089$') { throw "WEB_ORIGIN must use port 8089" }
  if ($Values.JWT_SECRET.Length -lt 32) { throw "JWT_SECRET must contain at least 32 characters" }
  $Config = Get-Content -LiteralPath (Join-Path $Directory "data/opencode-config/opencode.json") -Raw
  if ($Config -notmatch '"model"' -or $Config -notmatch 'file:///plugin/dist/index\.js') { throw "OpenCode configuration requires model and Matrix plugin" }
  $PortBusy = $false
  try {
    $PortBusy = @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
      Where-Object { $_.Port -eq 8089 }).Count -gt 0
  } catch {
    Write-Warning "Unable to preflight port 8089; Docker will verify port binding."
  }
  if ($PortBusy) { throw "Port 8089 is already in use" }
  Invoke-Compose $Directory @("up","-d","--pull","never")
  Invoke-Compose $Directory @("ps")
  Write-Host "Access: $($Values.WEB_ORIGIN)"
}
function Upgrade-Services([string]$Target) {
  if (-not $Target) { throw "Usage: upgrade.bat path-to-existing-deployment" }
  $Target = (Resolve-Path -LiteralPath $Target).Path
  if ($Target -eq $Base) { throw "Extract new bundle into a separate directory" }
  Assert-Integrity $Base
  $Arch = Get-Platform $Base
  Assert-Engine $Arch
  if ((Get-Platform $Target) -ne $Arch) { throw "Cross-architecture in-place upgrade is not supported" }
  $Archive = Get-ImageArchive $Base $Arch
  foreach ($Item in @(".env","data","data/opencode-config/opencode.json","docker-compose.yml")) {
    if (-not (Test-Path -LiteralPath (Join-Path $Target $Item))) { throw "Old deployment missing $Item" }
  }
  $Backup = Join-Path (Split-Path $Target -Parent) ("requirements-manager-backups/" + (Get-Date -Format "yyyyMMdd-HHmmss-fff"))
  New-Item -ItemType Directory -Path $Backup -Force | Out-Null
  $Stopped = $false
  try {
    $Postgres = (Invoke-Compose $Target @("ps","-q","postgres") | Out-String).Trim()
    if (-not $Postgres) { throw "Old PostgreSQL must be running" }
    $RemoteDump = "/tmp/matrix-upgrade-$([Guid]::NewGuid().ToString('N')).dump"
    try {
      # Never redirect binary pg_dump through Windows PowerShell's text pipeline.
      Invoke-Docker @("exec",$Postgres,"pg_dump","-U","matrix","-d","matrix_requirements","-Fc","-f",$RemoteDump)
      Invoke-Docker @("cp","${Postgres}:$RemoteDump",(Join-Path $Backup "matrix_requirements.dump"))
    } finally {
      & docker exec $Postgres rm -f $RemoteDump | Out-Null
    }
    if ((Get-Item -LiteralPath (Join-Path $Backup "matrix_requirements.dump")).Length -le 0) { throw "Empty database backup" }
    Invoke-Docker @("load","-i",$Archive)
    $Stopped = $true
    Invoke-Compose $Target @("down")
    Invoke-Docker @("run","--rm","--user","0:0","--entrypoint","tar","-v","${Target}:/source:ro","-v","${Backup}:/backup","requirements-manager-postgres:$Arch","-czpf","/backup/persistent-data.tar.gz","-C","/source","data",".env")
    if ((Get-Item -LiteralPath (Join-Path $Backup "persistent-data.tar.gz")).Length -le 0) { throw "Empty persistent data backup" }
    $Hashes = foreach ($Name in @("matrix_requirements.dump","persistent-data.tar.gz")) {
      "$((Get-Sha256 (Join-Path $Backup $Name)))  $Name"
    }
    [IO.File]::WriteAllText((Join-Path $Backup "BACKUP-SHA256SUMS"),(($Hashes -join "`n") + "`n"),[Text.Encoding]::ASCII)
    Copy-Item -LiteralPath (Join-Path $Target "docker-compose.yml") -Destination (Join-Path $Backup "previous-docker-compose.yml")
    if (Test-Path (Join-Path $Target "manifest.json")) { Copy-Item -LiteralPath (Join-Path $Target "manifest.json") -Destination (Join-Path $Backup "previous-manifest.json") }
    foreach ($Item in Get-ChildItem -LiteralPath $Base -File | Where-Object { $_.Extension -in ".sh",".bat",".ps1" -or $_.Name -in "docker-compose.yml","bundle-platform","manifest.json","README-OFFLINE.md" }) {
      Copy-Item -LiteralPath $Item.FullName -Destination (Join-Path $Target $Item.Name) -Force
    }
    $TargetBin = Join-Path $Target "bin"
    New-Item -ItemType Directory -Path $TargetBin -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $Base "bin/docker-compose") -Destination (Join-Path $TargetBin "docker-compose") -Force
    foreach ($Item in @(".env","data/postgres","data/projects","data/opencode-config/opencode.json")) {
      if (-not (Test-Path -LiteralPath (Join-Path $Target $Item))) { throw "Missing preserved data: $Item" }
    }
    Start-Services $Target
    for ($Attempt=0; $Attempt -lt 36; $Attempt++) {
      $Healthy = $true
      foreach ($Service in @("postgres","redis","opencode")) {
        $ID = (Invoke-Compose $Target @("ps","-q",$Service) | Out-String).Trim()
        if (-not $ID) { $Healthy = $false; continue }
        $Health = (Invoke-Docker @("inspect","--format","{{if .State.Health}}{{.State.Health.Status}}{{end}}",$ID) | Out-String).Trim()
        if ($Health -ne "healthy") { $Healthy = $false }
      }
      $Running = @(Invoke-Compose $Target @("ps","--status","running","-q","opencode","api","worker","web") | Where-Object { $_ })
      if ($Healthy -and $Running.Count -eq 4) {
        Invoke-Compose $Target @("ps")
        Write-Host "Upgrade complete. Backup: $Backup"
        return
      }
      Start-Sleep -Seconds 5
    }
    throw "Services did not become healthy within 180 seconds"
  } catch {
    if ($Stopped) { Write-Warning "Upgrade incomplete; services may be stopped or partially started. Backup: $Backup" }
    throw
  }
}

function Normalize-DeploymentPath([string]$Path) {
  # Docker Desktop may expose bind sources using a Linux VM path.
  if ($Path -match '^/(?:run/desktop/mnt/host|host_mnt|mnt)/([a-zA-Z])(/.*)?$') {
    $Path = $Matches[1] + ":" + $Matches[2]
  }
  return [IO.Path]::GetFullPath($Path.Replace('/','\')).TrimEnd('\')
}
function Get-UninstallContainer([string]$ID) {
  $Info = (Invoke-Docker @("inspect",$ID) | Out-String) | ConvertFrom-Json
  return @($Info)[0]
}
function Assert-UninstallOwner($Container, [string]$Directory, [string[]]$Services) {
  $Labels = $Container.Config.Labels
  $Owner = $Labels.'com.docker.compose.project.working_dir'
  $Service = $Labels.'com.docker.compose.service'
  if (-not $Owner -or (Normalize-DeploymentPath $Owner) -ne (Normalize-DeploymentPath $Directory)) {
    throw "Compose project belongs to another deployment: $Owner"
  }
  $Config = $Labels.'com.docker.compose.project.config_files'
  if (-not $Config -or (Normalize-DeploymentPath $Config) -ne (Normalize-DeploymentPath (Join-Path $Directory "docker-compose.yml"))) {
    throw "Container uses another Compose configuration: $Config"
  }
  if ($Service -notin $Services) { throw "Refusing to remove unknown service: $Service" }
}
function Get-UninstallOwned([string]$Directory, [string[]]$Services) {
  foreach ($ID in @(Invoke-Docker @("ps","-aq","--filter","label=com.docker.compose.project=requirements-manager"))) {
    if (-not "$ID".Trim()) { continue }
    $Container = Get-UninstallContainer $ID
    Assert-UninstallOwner $Container $Directory $Services
    [PSCustomObject]@{ID=$ID; Service=$Container.Config.Labels.'com.docker.compose.service'}
  }
}
function Assert-UninstallDataPaths([string]$Directory) {
  foreach ($Name in @("data",".env")) {
    $Path = Join-Path $Directory $Name
    if (-not (Test-Path -LiteralPath $Path)) { continue }
    $Item = Get-Item -LiteralPath $Path -Force
    if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing linked data path: $Path" }
    if ($Name -eq "data" -and -not $Item.PSIsContainer) { throw "data must be a directory" }
    if ($Name -eq ".env" -and $Item.PSIsContainer) { throw ".env must be a file" }
    if ((Resolve-Path -LiteralPath $Path).Path -ne $Path) { throw "Unexpected resolved path: $Path" }
  }
}
function Assert-NoExternalMounts([string]$Directory, [string[]]$OwnedIDs) {
  $Root = Normalize-DeploymentPath $Directory
  foreach ($ID in @(Invoke-Docker @("ps","-aq"))) {
    if (-not "$ID".Trim() -or $ID -in $OwnedIDs) { continue }
    $Info = Get-UninstallContainer $ID
    foreach ($Mount in $Info.Mounts) {
      if ($Mount.Type -ne "bind" -or -not $Mount.Source) { continue }
      $Source = Normalize-DeploymentPath $Mount.Source
      if ($Source -eq $Root -or $Source -eq "$Root\data" -or
          $Source -eq "$Root\.env" -or
          $Source.StartsWith("$Root\data\",[StringComparison]::OrdinalIgnoreCase) -or
          "$Root\data\".StartsWith("$Source\",[StringComparison]::OrdinalIgnoreCase)) {
        throw "Container $ID uses this deployment's data: $($Mount.Source)"
      }
    }
  }
}
function Move-UninstallDataToBackup([string]$Directory) {
  Assert-UninstallDataPaths $Directory
  $Data = Join-Path $Directory "data"
  $EnvFile = Join-Path $Directory ".env"
  $RuntimeData = $false
  if (Test-Path -LiteralPath $Data) {
    foreach ($Item in Get-ChildItem -LiteralPath $Data -Force) {
      if ($Item.Name -ne "opencode-config" -or -not $Item.PSIsContainer -or
          ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $RuntimeData = $true; break }
      foreach ($Child in Get-ChildItem -LiteralPath $Item.FullName -Force) {
        if ($Child.Name -ne "opencode.json.example" -or $Child.PSIsContainer -or
            ($Child.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $RuntimeData = $true; break }
      }
    }
  }
  if (-not $RuntimeData -and -not (Test-Path -LiteralPath $EnvFile)) { return }
  $Parent = (Resolve-Path -LiteralPath (Split-Path $Directory -Parent)).Path
  $Backup = Join-Path $Parent ("requirements-manager-uninstall-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss-fff") + "-" + [Guid]::NewGuid().ToString("N").Substring(0,8))
  New-Item -ItemType Directory -Path $Backup | Out-Null
  if ((Split-Path (Resolve-Path -LiteralPath $Backup).Path -Parent) -ne $Parent) { throw "Unexpected backup location" }
  Write-Host "Cold backup directory: $Backup"
  $Example = Join-Path $Data "opencode-config/opencode.json.example"
  $ExampleParent = Split-Path $Example -Parent
  if ((Test-Path -LiteralPath $Example -PathType Leaf) -and
      -not ((Get-Item -LiteralPath $Example -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -and
      -not ((Get-Item -LiteralPath $ExampleParent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Copy-Item -LiteralPath $Example -Destination (Join-Path $Backup "opencode.json.example")
  }
  # Move, not recursive deletion: preserve original files and permissions.
  if (Test-Path -LiteralPath $Data) { Move-Item -LiteralPath $Data -Destination (Join-Path $Backup "data") }
  if (Test-Path -LiteralPath $EnvFile) { Move-Item -LiteralPath $EnvFile -Destination (Join-Path $Backup ".env") }
  if (Test-Path -LiteralPath (Join-Path $Backup "opencode.json.example")) {
    New-Item -ItemType Directory -Path (Join-Path $Data "opencode-config") -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $Backup "opencode.json.example") -Destination $Example
  }
  Write-Host "Persistent data removed from deployment; cold backup retained: $Backup"
}
function Uninstall-Services([string[]]$Options) {
  $KeepImages = $false
  $PurgeData = $false
  $DryRun = $false
  foreach ($Option in $Options) {
    switch ($Option) {
      "--keep-images" { $KeepImages = $true }
      "--purge-data" { $PurgeData = $true }
      "--dry-run" { $DryRun = $true }
      { $_ -in "-h","--help" } {
        Write-Host "Usage: uninstall.bat [--keep-images] [--purge-data] [--dry-run]"
        Write-Host "Default: retain data/ and .env. Purge moves them to a separate cold backup."
        return
      }
      default { throw "Unknown uninstall option: $Option" }
    }
  }
  $Directory = (Resolve-Path -LiteralPath $Base).Path
  $Arch = Get-Platform $Directory
  Assert-Engine $Arch
  $Services = @("api","worker","web","opencode","postgres","redis")
  $Owned = @(Get-UninstallOwned $Directory $Services)
  $Networks = @(Invoke-Docker @("network","ls","--filter","label=com.docker.compose.project=requirements-manager","--format","{{.Name}}"))
  Write-Host "Deployment: $Directory ($Arch)"
  Write-Host "Containers: $($Owned.ID -join ', ')"
  Write-Host "Networks: $($Networks -join ', ') (only dedicated, unused networks)"
  if ($KeepImages) { Write-Host "Keep images" }
  else { Write-Host "Remove unused images: $(($Services | ForEach-Object { "requirements-manager-${_}:$Arch" }) -join ', ')" }
  if ($PurgeData) {
    Assert-UninstallDataPaths $Directory
    Assert-NoExternalMounts $Directory @($Owned | ForEach-Object { $_.ID })
    Write-Host "Purge: move data/ and .env to a separate cold backup."
  } else { Write-Host "Keep data/ and .env" }
  if ($DryRun) { Write-Host "Dry run complete; no changes made."; return }
  if ($PurgeData) {
    if ((Read-Host "Type PURGE to confirm removal of accounts, projects, reviews and model configuration from this deployment") -cne "PURGE") {
      throw "Not confirmed; cancelled"
    }
  }
  $Owned = @(Get-UninstallOwned $Directory $Services)
  foreach ($Service in @("api","worker","web","opencode","redis","postgres")) {
    foreach ($Item in @($Owned | Where-Object { $_.Service -eq $Service })) {
      Assert-UninstallOwner (Get-UninstallContainer $Item.ID) $Directory $Services
      Invoke-Docker @("stop",$Item.ID)
      Invoke-Docker @("rm",$Item.ID)
    }
  }
  if (@(Get-UninstallOwned $Directory $Services).Count) { throw "Project containers remain; uninstall stopped" }
  foreach ($Network in $Networks) {
    if ($Network -notin @("requirements-manager_default","requirements-manager_matrix-proxy")) { continue }
    $Attached = (Invoke-Docker @("network","inspect","--format","{{len .Containers}}",$Network) | Out-String).Trim()
    if ($Attached -eq "0") { Invoke-Docker @("network","rm",$Network) }
    else { Write-Host "Keep network in use: $Network" }
  }
  if ($PurgeData) {
    Assert-NoExternalMounts $Directory @()
    Move-UninstallDataToBackup $Directory
  }
  if (-not $KeepImages) {
    foreach ($Service in $Services) {
      $Tag = "requirements-manager-${Service}:$Arch"
      $Present = (Invoke-Docker @("image","ls","--filter","reference=$Tag","--format","{{.ID}}") | Out-String).Trim()
      if (-not $Present) { continue }
      $Users = (Invoke-Docker @("ps","-aq","--filter","ancestor=$Tag") | Out-String).Trim()
      if ($Users) { Write-Host "Keep image used by another container: $Tag"; continue }
      Invoke-Docker @("image","rm",$Tag)
    }
  }
  Write-Host "Uninstall complete. Package, scripts and backups retained."
}

try {
  switch ($Action) {
    "install" {
      Assert-Integrity $Base
      $Arch = Get-Platform $Base
      Assert-Engine $Arch
      $Archive = Get-ImageArchive $Base $Arch
      foreach ($Folder in @("data/postgres","data/redis","data/projects","data/opencode-config")) { New-Item -ItemType Directory -Path (Join-Path $Base $Folder) -Force | Out-Null }
      Copy-IfMissing (Join-Path $Base ".env.example") (Join-Path $Base ".env")
      Copy-IfMissing (Join-Path $Base "data/opencode-config/opencode.json.example") (Join-Path $Base "data/opencode-config/opencode.json")
      Invoke-Docker @("load","-i",$Archive)
      Write-Host "Installation complete. Configure .env, run start.bat, then sign in to the Web UI and open Settings > Model configuration."
    }
    "start" { Start-Services $Base }
    "stop" { Invoke-Compose $Base @("down") }
    "status" { Invoke-Compose $Base @("ps") }
    "logs" { Invoke-Compose $Base (@("logs","-f","--tail=200") + $Arguments) }
    "compose" { Invoke-Compose $Base $Arguments }
    "upgrade" { Upgrade-Services $Arguments[0] }
    "uninstall" { Uninstall-Services $Arguments }
  }
  exit 0
} catch {
  Write-Error $_ -ErrorAction Continue
  exit 1
}
