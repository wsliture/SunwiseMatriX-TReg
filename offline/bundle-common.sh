#!/usr/bin/env sh
# Internal shared helpers (sourced by the public shell entry points).
bundle_platform() {
  if [ -f "$1/bundle-platform" ]; then
    tr -d '\r\n' < "$1/bundle-platform"
  elif [ -f "$1/requirements-manager-arm64-images.tar" ] || grep -q 'requirements-manager-postgres:arm64' "$1/docker-compose.yml"; then
    printf '%s' arm64
  elif grep -q 'requirements-manager-postgres:amd64' "$1/docker-compose.yml"; then
    printf '%s' amd64
  else
    return 1
  fi
}
bundle_archive() {
  archive="SunwiseMatriX-TReg-$2-images.tar"
  if [ "$2" = arm64 ] && [ ! -f "$1/$archive" ]; then
    archive=requirements-manager-arm64-images.tar
  fi
  printf '%s' "$archive"
}
check_engine_platform() {
  engine=$(docker info --format '{{.OSType}}/{{.Architecture}}') || return 1
  case "$engine:$1" in
    linux/aarch64:arm64|linux/arm64:arm64|linux/x86_64:amd64|linux/amd64:amd64) ;;
    *) echo "Docker Engine architecture mismatch: $engine (bundle: $1)" >&2; return 1 ;;
  esac
}
