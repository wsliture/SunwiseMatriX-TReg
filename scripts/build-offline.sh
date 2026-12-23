#!/usr/bin/env bash
# Native Linux offline builder. Requires Bash, Docker Buildx, curl, tar, Python 3.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_root=$(cd -- "$script_dir/.." && pwd)
repository_root=$(cd -- "$project_root/.." && pwd)

usage() {
  cat <<'HELP'
Usage: build-offline.sh arm64|amd64 [options]
  --output-directory PATH              Output directory (relative to requirements-manager)
  --compose-version VERSION            Docker Compose release (default v2.39.2)
  --download-cache-directory PATH      Download cache (default release/download-cache)
  --host-proxy-url URL                 Proxy reachable from the build containers
  --refresh-downloads                   Download Compose again
  --reuse-local-third-party-images      Reuse local PostgreSQL and Redis images
  --skip-build                          Skip application image builds

The previous PowerShell-style flags (e.g. -ReuseLocalThirdPartyImages) also work.
HELP
}
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

architecture=${1:-}
case "$architecture" in
  arm64) compose_arch=aarch64; elf_machine=183; node_arch=arm64 ;;
  amd64) compose_arch=x86_64; elf_machine=62; node_arch=x64 ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
shift
output_directory="release/SunwiseMatriX-TReg-$architecture-offline"
compose_version=v2.39.2
download_cache_directory=release/download-cache
host_proxy_url=
refresh_downloads=false
reuse_third_party=false
skip_build=false
while (($#)); do
  case "$1" in
    --output-directory|-OutputDirectory) (($# >= 2)) || fail "Missing value for $1"; output_directory=$2; shift 2 ;;
    --compose-version|-ComposeVersion) (($# >= 2)) || fail "Missing value for $1"; compose_version=$2; shift 2 ;;
    --download-cache-directory|-DownloadCacheDirectory) (($# >= 2)) || fail "Missing value for $1"; download_cache_directory=$2; shift 2 ;;
    --host-proxy-url|-HostProxyUrl) (($# >= 2)) || fail "Missing value for $1"; host_proxy_url=$2; shift 2 ;;
    --refresh-downloads|-RefreshDownloads) refresh_downloads=true; shift ;;
    --reuse-local-third-party-images|-ReuseLocalThirdPartyImages) reuse_third_party=true; shift ;;
    --skip-build|-SkipBuild) skip_build=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown option: $1" ;;
  esac
done

for tool in docker curl tar python3 realpath mktemp; do
  command -v "$tool" >/dev/null || fail "Missing required command: $tool"
done
[[ $compose_version =~ ^[A-Za-z0-9._-]+$ ]] || fail "Invalid Compose version"
[[ -n $output_directory && -n $download_cache_directory ]] || fail "Empty directory path"

resolve_project_path() {
  if [[ $1 = /* ]]; then realpath -m -- "$1"; else realpath -m -- "$project_root/$1"; fi
}
# Keep the final component unresolved so that a symlink cannot be treated as a normal output directory.
[[ $output_directory = /* ]] || output_directory="$project_root/$output_directory"
output_directory=${output_directory%/}
output_parent=$(realpath -m -- "$(dirname -- "$output_directory")")
output_path="$output_parent/$(basename -- "$output_directory")"
cache_path=$(resolve_project_path "$download_cache_directory")
platform="linux/$architecture"
archive_name="SunwiseMatriX-TReg-$architecture-images.tar"
helper="$script_dir/offline-package.py"
python3 "$helper" check-output "$output_path" "$platform"
[[ $cache_path != "$output_path" && $cache_path != "$output_path/"* ]] || fail "Download cache must not be inside the package output"

proxy_args=()
if [[ -n $host_proxy_url ]]; then
  export HTTP_PROXY="$host_proxy_url" HTTPS_PROXY="$host_proxy_url"
  container_proxy_url=$host_proxy_url
  # Docker's Linux bridge cannot use localhost inside the build container.
  if [[ $host_proxy_url =~ ^[a-zA-Z]+://(localhost|127\.0\.0\.1)(:[0-9]+)?(/.*)?$ ]]; then
    container_proxy_url=${host_proxy_url/127.0.0.1/host.docker.internal}
    container_proxy_url=${container_proxy_url/localhost/host.docker.internal}
    proxy_args+=(--add-host host.docker.internal:host-gateway)
  fi
  proxy_args+=(--build-arg "HTTP_PROXY=$container_proxy_url" --build-arg "HTTPS_PROXY=$container_proxy_url")
fi

docker buildx version
images=()
image_tag() { printf 'requirements-manager-%s:%s' "$1" "$architecture"; }
for service in api worker web; do
  tag=$(image_tag "$service")
  images+=("$tag")
  if ! $skip_build; then
    docker buildx build --platform "$platform" --load "${proxy_args[@]}" --target "$service" -t "$tag" -f "$project_root/docker/app.Dockerfile" "$project_root"
  fi
done
opencode_image=$(image_tag opencode)
images+=("$opencode_image")
if ! $skip_build; then
  docker buildx build --platform "$platform" --load "${proxy_args[@]}" -t "$opencode_image" -f "$project_root/docker/opencode.Dockerfile" "$repository_root"
fi

check_image() {
  local actual
  actual=$(docker image inspect "$1" --format '{{.Architecture}}') || fail "Image missing: $1"
  [[ $actual == "$architecture" ]] || fail "Incorrect image architecture: $1 ($actual)"
}
for service in postgres redis; do
  tag=$(image_tag "$service")
  images+=("$tag")
  if $reuse_third_party; then
    check_image "$tag"
    printf 'Reusing %s\n' "$tag"
  else
    case "$service" in postgres) base=postgres:16-alpine ;; redis) base=redis:7-alpine ;; esac
    docker buildx build --platform "$platform" --load "${proxy_args[@]}" --build-arg "BASE_IMAGE=$base" -t "$tag" -f "$project_root/docker/third-party.Dockerfile" "$project_root"
  fi
done
for image in "${images[@]}"; do check_image "$image"; done

docker run --rm --platform "$platform" --entrypoint node "$opencode_image" -e "if (process.arch !== '$node_arch') process.exit(1); console.log(process.arch, 'node runtime ok')"
docker run --rm --platform "$platform" --entrypoint sh "$opencode_image" -lc "test -s /plugin/dist/direct-phase2-runner.js && ! grep -aEq 'Bun\.(serve|file|Glob)|import\.meta\.dir' /plugin/dist/direct-phase2-runner.js"

runner_name="requirements-manager-opencode-$architecture-check-$$-$RANDOM"
runner_container=
stage=
cleanup() {
  if [[ -n $runner_container ]]; then docker rm -f "$runner_container" >/dev/null 2>&1 || true; fi
  if [[ -n $stage ]]; then rm -rf -- "$stage"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
container_id=$(docker run -d --platform "$platform" --network none --name "$runner_name" \
  -e OPENCODE_SERVER_USERNAME=opencode -e OPENCODE_SERVER_PASSWORD=runner-check \
  -e PROJECTS_ROOT=/data/projects -e MATRIX_PHASE2_RUNNER_PORT=4097 \
  "$opencode_image" opencode serve --hostname 0.0.0.0 --port 4096 --print-logs --log-level INFO)
[[ -n $container_id ]] || fail "Could not start OpenCode verification container"
runner_container=$runner_name
healthy=false
for ((attempt=1; attempt<=60; attempt++)); do
  if docker exec "$runner_container" sh -c 'node /usr/local/bin/opencode-healthcheck.mjs >/dev/null 2>&1'; then healthy=true; break; fi
  sleep 1
done
if ! $healthy; then
  docker logs "$runner_container" || true
  fail "OpenCode or Phase 2 runner health check failed"
fi
docker exec "$runner_container" node /usr/local/bin/opencode-healthcheck.mjs --session
docker rm -f "$runner_container" >/dev/null
runner_container=

mkdir -p -- "$cache_path" "$output_parent"
compose_cache="$cache_path/docker-compose-$compose_version-linux-$compose_arch"
if $refresh_downloads || ! python3 "$helper" check-elf "$compose_cache" "$elf_machine"; then
  partial="$compose_cache.partial"
  if $refresh_downloads; then rm -f -- "$partial"; fi
  # An invalid complete partial must not block future attempts.
  if [[ -f $partial ]] && python3 "$helper" check-elf "$partial" "$elf_machine"; then
    : # Resume any interrupted valid ELF download.
  elif [[ -f $partial ]]; then
    rm -f -- "$partial"
  fi
  download_proxy_args=()
  if [[ -n $host_proxy_url ]]; then download_proxy_args+=(--proxy "$host_proxy_url"); fi
  curl --fail --location --retry 8 --retry-delay 3 --retry-all-errors --continue-at - "${download_proxy_args[@]}" \
    --output "$partial" "https://github.com/docker/compose/releases/download/$compose_version/docker-compose-linux-$compose_arch"
  python3 "$helper" check-elf "$partial" "$elf_machine" || fail "Downloaded Compose does not match $architecture"
  mv -f -- "$partial" "$compose_cache"
else
  printf 'Reusing cached Docker Compose: %s\n' "$compose_cache"
fi

# Stage the complete package before replacing any previous build.
stage=$(mktemp -d -- "$output_parent/.offline-build.XXXXXXXX")
package="$stage/$(basename -- "$output_path")"
mkdir -- "$package"
docker image save -o "$package/$archive_name" "${images[@]}"
python3 "$helper" assemble "$project_root" "$package" "$architecture" "$compose_version" "$compose_cache" "${images[@]}"
tar -czf "$package.tar.gz" -C "$stage" "$(basename -- "$package")"
python3 "$helper" publish "$package" "$output_path" "$platform"
printf 'Offline deployment directory: %s\nOffline archive: %s.tar.gz\n' "$output_path" "$output_path"
