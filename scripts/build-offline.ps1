param(
  [Parameter(Mandatory=$true)]
  [ValidateSet("arm64", "amd64")] [string]$Architecture,
  [string]$OutputDirectory = "",
  [string]$ComposeVersion = "v2.39.2",
  [string]$DownloadCacheDirectory = "release/download-cache",
  [string]$HostProxyUrl = "",
  [switch]$RefreshDownloads,
  [switch]$ReuseLocalThirdPartyImages,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

function Get-Sha256([string]$Path) {
  $Stream = [IO.File]::OpenRead($Path)
  $Hash = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($Hash.ComputeHash($Stream)).Replace("-", "").ToLowerInvariant() }
  finally { $Hash.Dispose(); $Stream.Dispose() }
}

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$RepositoryRoot = (Resolve-Path (Join-Path $ProjectRoot "..")).Path
$Platform = "linux/$Architecture"
$ArchLabel = $Architecture.ToUpperInvariant()
$ComposeArch = if ($Architecture -eq "arm64") { "aarch64" } else { "x86_64" }
$ElfMachine = if ($Architecture -eq "arm64") { 0xb7 } else { 0x3e }
$NodeArch = if ($Architecture -eq "arm64") { "arm64" } else { "x64" }
if (-not $OutputDirectory) { $OutputDirectory = "release/SunwiseMatriX-TReg-$Architecture-offline" }
$OutputPath = if ([System.IO.Path]::IsPathRooted($OutputDirectory)) {
  [System.IO.Path]::GetFullPath($OutputDirectory)
} else {
  [System.IO.Path]::GetFullPath((Join-Path $ProjectRoot $OutputDirectory))
}
$OutputPath = $OutputPath.TrimEnd([char[]]@('/', '\'))
# Only replace a dedicated build output, never an arbitrary or deployed directory.
if (Test-Path -LiteralPath $OutputPath) {
  $ExistingManifest = Join-Path $OutputPath "manifest.json"
  if (-not (Test-Path -LiteralPath $ExistingManifest -PathType Leaf) -or
      (Test-Path (Join-Path $OutputPath ".env")) -or
      (Test-Path (Join-Path $OutputPath "data/postgres")) -or
      (Test-Path (Join-Path $OutputPath "data/redis")) -or
      (Test-Path (Join-Path $OutputPath "data/projects")) -or
      (Test-Path (Join-Path $OutputPath "data/opencode-config/opencode.json"))) {
    throw "Refusing to overwrite an existing non-build or deployed directory: $OutputPath"
  }
  $Existing = Get-Content -LiteralPath $ExistingManifest -Raw | ConvertFrom-Json
  if ($Existing.platform -ne $Platform) { throw "Existing output has another architecture: $OutputPath" }
  $ExistingItem = Get-Item -LiteralPath $OutputPath -Force
  if ($ExistingItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing a linked output directory" }
}
$DownloadCachePath = if ([System.IO.Path]::IsPathRooted($DownloadCacheDirectory)) {
  [System.IO.Path]::GetFullPath($DownloadCacheDirectory)
} else {
  [System.IO.Path]::GetFullPath((Join-Path $ProjectRoot $DownloadCacheDirectory))
}
$ImagesArchive = Join-Path $OutputPath "SunwiseMatriX-TReg-$Architecture-images.tar"
$BundleArchive = "$OutputPath.tar.gz"
$BuildProxyArguments = @()
if ($HostProxyUrl) {
  $env:HTTP_PROXY = $HostProxyUrl
  $env:HTTPS_PROXY = $HostProxyUrl
  $ContainerProxyUrl = $HostProxyUrl -replace '127\.0\.0\.1', 'host.docker.internal' -replace 'localhost', 'host.docker.internal'
  $BuildProxyArguments = @(
    "--build-arg", "HTTP_PROXY=$ContainerProxyUrl",
    "--build-arg", "HTTPS_PROXY=$ContainerProxyUrl"
  )
}

function Invoke-Checked([string]$Command, [string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "命令执行失败：$Command $($Arguments -join ' ')"
  }
}

function Invoke-Download([string]$Uri, [string]$Destination, [string]$ProxyUrl = "") {
  $Arguments = @(
    "--fail",
    "--location",
    "--retry", "8",
    "--retry-delay", "3",
    "--retry-all-errors",
    "--continue-at", "-",
    "--output", $Destination
  )
  if ($ProxyUrl) {
    $Arguments += @("--proxy", $ProxyUrl)
  }
  $Arguments += $Uri
  Invoke-Checked $(if ($env:OS -eq "Windows_NT") { "curl.exe" } else { "curl" }) $Arguments
}

function Test-TargetElf([string]$Path) {
  if (-not (Test-Path $Path -PathType Leaf)) {
    return $false
  }
  $Stream = [System.IO.File]::OpenRead($Path)
  try {
    if ($Stream.Length -lt 20) {
      return $false
    }
    $Header = New-Object byte[] 20
    if ($Stream.Read($Header, 0, $Header.Length) -ne $Header.Length) {
      return $false
    }
    # ELF magic + 64-bit + little-endian + e_machine=target architecture.
    return $Header[0] -eq 0x7f -and $Header[1] -eq 0x45 -and $Header[2] -eq 0x4c -and `
      $Header[3] -eq 0x46 -and $Header[4] -eq 2 -and $Header[5] -eq 1 -and `
      $Header[18] -eq $ElfMachine -and $Header[19] -eq 0x00
  } finally {
    $Stream.Dispose()
  }
}

function Get-CachedComposeDownload(
  [string]$Uri,
  [string]$CachePath,
  [string]$ProxyUrl = "",
  [switch]$Refresh
) {
  if (-not $Refresh -and (Test-TargetElf $CachePath)) {
    Write-Host "复用已缓存的${ArchLabel}二进制：$CachePath"
    return $CachePath
  }

  New-Item (Split-Path $CachePath -Parent) -ItemType Directory -Force | Out-Null
  $PartialPath = "$CachePath.partial"
  if ($Refresh -and (Test-Path $PartialPath)) {
    Remove-Item $PartialPath -Force
  }
  Write-Host "下载${ArchLabel}二进制到缓存：$CachePath"
  Invoke-Download $Uri $PartialPath $ProxyUrl
  if (-not (Test-TargetElf $PartialPath)) {
    throw "下载文件不是有效的Linux ${ArchLabel} ELF二进制：$PartialPath"
  }
  Move-Item $PartialPath $CachePath -Force
  return $CachePath
}

Write-Host "检查Docker Buildx..."
Invoke-Checked "docker" @("buildx", "version")

if (-not $SkipBuild) {
  Write-Host "构建${ArchLabel} API镜像..."
  Invoke-Checked "docker" (@("buildx", "build", "--platform", "$Platform", "--load") + $BuildProxyArguments + @("--target", "api", "-t", "requirements-manager-api:${Architecture}", "-f", (Join-Path $ProjectRoot "docker/app.Dockerfile"), $ProjectRoot))

  Write-Host "构建${ArchLabel} Worker镜像..."
  Invoke-Checked "docker" (@("buildx", "build", "--platform", "$Platform", "--load") + $BuildProxyArguments + @("--target", "worker", "-t", "requirements-manager-worker:${Architecture}", "-f", (Join-Path $ProjectRoot "docker/app.Dockerfile"), $ProjectRoot))

  Write-Host "构建${ArchLabel} Web镜像..."
  Invoke-Checked "docker" (@("buildx", "build", "--platform", "$Platform", "--load") + $BuildProxyArguments + @("--target", "web", "-t", "requirements-manager-web:${Architecture}", "-f", (Join-Path $ProjectRoot "docker/app.Dockerfile"), $ProjectRoot))

  Write-Host "构建${ArchLabel} OpenCode镜像..."
  Invoke-Checked "docker" (@("buildx", "build", "--platform", "$Platform", "--load") + $BuildProxyArguments + @("-t", "requirements-manager-opencode:${Architecture}", "-f", (Join-Path $ProjectRoot "docker/opencode.Dockerfile"), $RepositoryRoot))
}

$ThirdPartyImageDefinitions = @(
  @{ Source = "postgres:16-alpine"; Target = "requirements-manager-postgres:${Architecture}" },
  @{ Source = "redis:7-alpine"; Target = "requirements-manager-redis:${Architecture}" }
)
foreach ($Definition in $ThirdPartyImageDefinitions) {
  if ($ReuseLocalThirdPartyImages) {
    $LocalArchitecture = & docker image inspect $Definition.Target --format "{{.Architecture}}"
    if ($LASTEXITCODE -ne 0 -or "$LocalArchitecture".Trim() -ne $Architecture) {
      throw "无法复用本地镜像：$($Definition.Target) 不存在或不是${ArchLabel}架构。请先导入可信的${ArchLabel}镜像，或去掉-ReuseLocalThirdPartyImages重新构建。"
    }
    Write-Host "复用本地${ArchLabel}基础镜像：$($Definition.Target)"
    continue
  }
  Write-Host "构建${ArchLabel}基础镜像：$($Definition.Source) -> $($Definition.Target)"
  Invoke-Checked "docker" (@(
    "buildx", "build",
    "--platform", "$Platform",
    "--load"
  ) + $BuildProxyArguments + @(
    "--build-arg", "BASE_IMAGE=$($Definition.Source)",
    "-t", $Definition.Target,
    "-f", (Join-Path $ProjectRoot "docker/third-party.Dockerfile"),
    $ProjectRoot
  ))
}

$ApplicationImages = @(
  "requirements-manager-api:${Architecture}",
  "requirements-manager-worker:${Architecture}",
  "requirements-manager-web:${Architecture}",
  "requirements-manager-opencode:${Architecture}"
)
$ThirdPartyImages = $ThirdPartyImageDefinitions | ForEach-Object { $_.Target }
$AllImages = $ApplicationImages + $ThirdPartyImages
foreach ($Image in $AllImages) {
  $ActualArchitecture = & docker image inspect $Image --format "{{.Architecture}}" 2>$null
  if ($LASTEXITCODE -ne 0 -or "$ActualArchitecture".Trim() -ne $Architecture) {
    throw "镜像不是${ArchLabel}架构或不存在：$Image（检测结果：$ActualArchitecture）"
  }
}

Write-Host "验证${ArchLabel} OpenCode镜像中的Node Phase 2 runner..."
$OpenCodeImage = "requirements-manager-opencode:${Architecture}"
Invoke-Checked "docker" @(
  "run", "--rm", "--platform", "$Platform", "--entrypoint", "node",
  $OpenCodeImage, "-e", "if (process.arch !== '$NodeArch') process.exit(1); console.log(process.arch, 'node runtime ok')"
)
Invoke-Checked "docker" @(
  "run", "--rm", "--platform", "$Platform", "--entrypoint", "sh", $OpenCodeImage, "-lc",
  "test -s /plugin/dist/direct-phase2-runner.js && ! grep -aEq 'Bun\.(serve|file|Glob)|import\.meta\.dir' /plugin/dist/direct-phase2-runner.js"
)

$RunnerCheckContainer = "requirements-manager-opencode-$Architecture-check-$PID"
try {
  $ContainerId = (& docker run -d --platform $Platform --network none --name $RunnerCheckContainer `
    -e OPENCODE_SERVER_USERNAME=opencode `
    -e OPENCODE_SERVER_PASSWORD=runner-check `
    -e PROJECTS_ROOT=/data/projects `
    -e MATRIX_PHASE2_RUNNER_PORT=4097 `
    $OpenCodeImage opencode serve --hostname 0.0.0.0 --port 4096 --print-logs --log-level INFO).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $ContainerId) {
    throw "无法启动${ArchLabel} OpenCode镜像验证容器"
  }
  $Healthy = $false
  for ($Attempt = 1; $Attempt -le 60; $Attempt++) {
    # 服务启动期间健康检查失败是预期状态。让容器内的shell吞掉探测输出，
    # 避免Windows PowerShell把Node的stderr升级为NativeCommandError并提前终止轮询。
    & docker exec $RunnerCheckContainer sh -c "node /usr/local/bin/opencode-healthcheck.mjs >/dev/null 2>&1"
    if ($LASTEXITCODE -eq 0) {
      $Healthy = $true
      break
    }
    Start-Sleep -Seconds 1
  }
  if (-not $Healthy) {
    & docker logs $RunnerCheckContainer
    throw "${ArchLabel} OpenCode或Phase 2 runner健康检查失败"
  }
  Invoke-Checked "docker" @("exec", $RunnerCheckContainer, "node", "/usr/local/bin/opencode-healthcheck.mjs", "--session")
  Write-Host "${ArchLabel} OpenCode离线会话、Matrix命令注册及Node Phase 2 runner检查通过"
} finally {
  & docker rm -f $RunnerCheckContainer *> $null
}

if (Test-Path $OutputPath) {
  $ResolvedOutput = (Resolve-Path -LiteralPath $OutputPath).Path
  if ($ResolvedOutput -ne $OutputPath) { throw "Unexpected resolved output path: $ResolvedOutput" }
  Remove-Item -LiteralPath $ResolvedOutput -Recurse -Force
}
New-Item $OutputPath -ItemType Directory | Out-Null
New-Item (Join-Path $OutputPath "bin") -ItemType Directory | Out-Null
New-Item (Join-Path $OutputPath "data/opencode-config") -ItemType Directory -Force | Out-Null

Copy-Item (Join-Path $ProjectRoot "docker-compose.offline-$Architecture.yml") (Join-Path $OutputPath "docker-compose.yml")
Copy-Item (Join-Path $ProjectRoot ".env.offline.example") (Join-Path $OutputPath ".env.example")
Copy-Item (Join-Path $ProjectRoot "offline/opencode.json.example") (Join-Path $OutputPath "data/opencode-config/opencode.json.example")
foreach ($Script in Get-ChildItem (Join-Path $ProjectRoot "offline") -File | Where-Object { $_.Extension -in ".sh", ".bat", ".ps1" }) {
  $Content = [IO.File]::ReadAllText($Script.FullName)
  $Content = $Content -replace "\r\n", "`n"
  if ($Script.Extension -eq ".bat") { $Content = $Content -replace "`n", "`r`n" }
  # Windows PowerShell 5.1 requires BOM for non-ASCII script source.
  $Encoding = New-Object System.Text.UTF8Encoding ($Script.Extension -eq ".ps1")
  [IO.File]::WriteAllText((Join-Path $OutputPath $Script.Name), $Content, $Encoding)
}
[IO.File]::WriteAllText((Join-Path $OutputPath "bundle-platform"), "$Architecture`n", [Text.Encoding]::ASCII)
Copy-Item (Join-Path $ProjectRoot "offline/README-OFFLINE.md") $OutputPath

$ComposeUrl = "https://github.com/docker/compose/releases/download/$ComposeVersion/docker-compose-linux-$ComposeArch"
$ComposePath = Join-Path $OutputPath "bin/docker-compose"
$ComposeCacheName = "docker-compose-$($ComposeVersion -replace '[^A-Za-z0-9._-]', '_')-linux-$ComposeArch"
$ComposeCachePath = Join-Path $DownloadCachePath $ComposeCacheName
Write-Host "准备${ArchLabel} Docker Compose：$ComposeVersion"
$CachedComposePath = Get-CachedComposeDownload $ComposeUrl $ComposeCachePath $HostProxyUrl -Refresh:$RefreshDownloads
Copy-Item $CachedComposePath $ComposePath

Write-Host "导出${ArchLabel}镜像归档，文件可能较大..."
Invoke-Checked "docker" (@("image", "save", "-o", $ImagesArchive) + $AllImages)

# Measure archived bytes, counting shared layers only once across all tags.
$ImageManifest = (Invoke-Checked "tar" @("-xOf", $ImagesArchive, "manifest.json") | Out-String) | ConvertFrom-Json
$ArchiveEntrySizes = @{}
Invoke-Checked "tar" @("-tvf", $ImagesArchive) | ForEach-Object {
  if ($_ -match '^\S+\s+(?:\d+\s+\S+\s+\S+|\S+/\S+)\s+(\d+)\s+.*\s(\S+)$') {
    $ArchiveEntrySizes[$Matches[2]] = [long]$Matches[1]
  }
}
$UniqueLayers = @{}
foreach ($Image in $ImageManifest) {
  $ImageLayerBytes = 0L
  foreach ($Layer in $Image.Layers) {
    if (-not $ArchiveEntrySizes.ContainsKey($Layer)) {
      throw "无法读取镜像归档中的层大小：$Layer"
    }
    $UniqueLayers[$Layer] = $ArchiveEntrySizes[$Layer]
    $ImageLayerBytes += $ArchiveEntrySizes[$Layer]
  }
  Write-Host ("{0}: {1:N1} MiB（含共享层）" -f ($Image.RepoTags -join ", "), ($ImageLayerBytes / 1MB))
}
$UniqueLayerBytes = [long](($UniqueLayers.Values | Measure-Object -Sum).Sum)
$ImageArchiveBytes = (Get-Item $ImagesArchive).Length

$IntegrityFiles = @(
  "SunwiseMatriX-TReg-$Architecture-images.tar",
  "bin/docker-compose",
  "docker-compose.yml",
  ".env.example",
  "data/opencode-config/opencode.json.example",
  "README-OFFLINE.md",
  "bundle-platform"
) + (Get-ChildItem $OutputPath -File | Where-Object { $_.Extension -in ".sh", ".bat", ".ps1" } | ForEach-Object { $_.Name })
$IntegrityLines = $IntegrityFiles |
  Sort-Object -Unique |
  ForEach-Object {
    $AbsolutePath = Join-Path $OutputPath $_
    $Hash = Get-Sha256 $AbsolutePath
    "$Hash  $($_ -replace '\\', '/')"
  }
$Sha256SumsPath = Join-Path $OutputPath "SHA256SUMS"
# The bundle is consumed by GNU sha256sum on Linux. PowerShell's Set-Content
# uses the host platform newline, so packages built on Windows used to contain
# CRLF here and sha256sum treated the trailing CR as part of every filename.
# Write the manifest as ASCII with explicit Unix LF line endings instead.
$Sha256SumsContent = ($IntegrityLines -join "`n") + "`n"
[System.IO.File]::WriteAllText(
  $Sha256SumsPath,
  $Sha256SumsContent,
  [System.Text.Encoding]::ASCII
)

$Sha256SumsBytes = [System.IO.File]::ReadAllBytes($Sha256SumsPath)
if ($Sha256SumsBytes -contains 13) {
  throw "SHA256SUMS包含CR字符，无法生成Linux离线包"
}

$Manifest = [ordered]@{
  generatedAt = (Get-Date).ToString("o")
  platform = $Platform
  product = "SunwiseMatriX-TReg"
  imageArchive = "SunwiseMatriX-TReg-$Architecture-images.tar"
  composeVersion = $ComposeVersion
  externalPort = 8089
  images = $AllImages
  imageArchiveBytes = $ImageArchiveBytes
  uniqueImageLayerBytes = $UniqueLayerBytes
}
$Manifest | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $OutputPath "manifest.json") -Encoding utf8

if (Test-Path $BundleArchive) {
  Remove-Item $BundleArchive -Force
}
if ($env:OS -ne "Windows_NT") {
  Invoke-Checked "chmod" (@("+x", $ComposePath) + @(Get-ChildItem $OutputPath -Filter "*.sh" | ForEach-Object { $_.FullName }))
}
Invoke-Checked "tar" @("-czf", $BundleArchive, "-C", (Split-Path $OutputPath -Parent), (Split-Path $OutputPath -Leaf))

$BundleBytes = (Get-Item $BundleArchive).Length
Write-Host ("镜像归档 {0:N1} MiB，去重镜像层 {1:N1} MiB，完整离线包 {2:N1} MiB" -f ($ImageArchiveBytes / 1MB), ($UniqueLayerBytes / 1MB), ($BundleBytes / 1MB))
if ($BundleBytes -gt 650MB) {
  Write-Warning "完整离线包超过 650 MiB 目标，请检查镜像层体积后再发布。"
}

Write-Host "离线部署目录已生成：$OutputPath" -ForegroundColor Green
Write-Host "可交付压缩包已生成：$BundleArchive" -ForegroundColor Green
