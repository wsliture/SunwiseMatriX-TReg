param(
  [string]$OutputDirectory = "",
  [string]$ComposeVersion = "v2.39.2",
  [string]$DownloadCacheDirectory = "release/download-cache",
  [string]$HostProxyUrl = "",
  [switch]$RefreshDownloads,
  [switch]$ReuseLocalThirdPartyImages,
  [switch]$SkipBuild
)

& (Join-Path $PSScriptRoot "build-offline.ps1") -Architecture arm64 @PSBoundParameters
