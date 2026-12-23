#!/usr/bin/env sh
# Remove only this offline deployment; keep persistent data by default.
set -eu
BASE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
. "$BASE_DIR/bundle-common.sh"

fail() { echo "错误：$*" >&2; exit 1; }
keep_images=0
purge_data=0
dry_run=0
for arg in "$@"; do
  case "$arg" in
    --keep-images) keep_images=1 ;;
    --purge-data) purge_data=1 ;;
    --dry-run) dry_run=1 ;;
    -h|--help)
      echo "用法：./uninstall.sh [--keep-images] [--purge-data] [--dry-run]"
      echo "默认保留 data/ 和 .env；彻底卸载会先将它们移至同级备份目录。"
      exit 0 ;;
    *) fail "未知参数：$arg" ;;
  esac
done
[ -f "$BASE_DIR/docker-compose.yml" ] || fail "缺少部署配置"
ARCH=$(bundle_platform "$BASE_DIR") || fail "无法识别包架构"
check_engine_platform "$ARCH"
project=requirements-manager
services="api worker web opencode postgres redis"
project_containers() {
  docker ps -aq --filter "label=com.docker.compose.project=$project"
}
assert_owner() {
  owner=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$1") || fail "无法检查容器 $1"
  # Compose uses an absolute project directory. Resolve it to account for symlinks.
  [ -d "$owner" ] || fail "容器 $1 的部署路径未知：$owner"
  owner=$(CDPATH= cd -- "$owner" && pwd -P)
  [ "$owner" = "$BASE_DIR" ] || fail "同名 Compose 项目属于其他部署：$owner"
  config=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$1")
  [ -f "$config" ] || fail "容器的 Compose 配置无法确认：$config"
  config_dir=$(CDPATH= cd -- "$(dirname "$config")" && pwd -P)
  [ "$config_dir/$(basename "$config")" = "$BASE_DIR/docker-compose.yml" ] || fail "容器使用其他 Compose 配置：$config"
  service=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}}' "$1")
  case " $services " in *" $service "*) [ -n "$service" ] || fail "容器服务未知" ;; *) fail "拒绝移除未知服务：$service" ;; esac
}
get_owned() {
  ids=$(project_containers) || fail "无法查询 Docker 容器"
  for id in $ids; do assert_owner "$id"; done
}
# No Compose down: the project name is shared across versions, so select explicit IDs.
get_owned
owned_ids=$ids
networks=$(docker network ls --filter "label=com.docker.compose.project=$project" --format '{{.Name}}') || fail "无法查询 Docker 网络"

assert_data_paths() {
  [ ! -L "$BASE_DIR/data" ] && [ ! -L "$BASE_DIR/.env" ] || fail "拒绝处理符号链接 data/ 或 .env"
  [ ! -e "$BASE_DIR/data" ] || [ -d "$BASE_DIR/data" ] || fail "data 不是目录"
  [ ! -e "$BASE_DIR/.env" ] || [ -f "$BASE_DIR/.env" ] || fail ".env 不是普通文件"
  if [ -e "$BASE_DIR/data" ]; then
    [ "$(stat -c %d "$BASE_DIR/data")" = "$(stat -c %d "$(dirname "$BASE_DIR")")" ] || fail "data 与备份目录不在同一文件系统，拒绝跨设备迁移"
  fi
  if [ -e "$BASE_DIR/.env" ]; then
    [ "$(stat -c %d "$BASE_DIR/.env")" = "$(stat -c %d "$(dirname "$BASE_DIR")")" ] || fail ".env 与备份目录不在同一文件系统"
  fi
}
assert_no_external_mounts() {
  all_ids=$(docker ps -aq) || fail "无法检查其他容器的挂载"
  for other in $all_ids; do
    case " $(printf '%s' "$owned_ids" | tr '\n' ' ') " in *" $other "*) continue ;; esac
    mounts=$(docker inspect --format '{{range .Mounts}}{{println .Source}}{{end}}' "$other") || fail "无法检查容器挂载：$other"
    while IFS= read -r mount; do
      [ -n "$mount" ] || continue
      [ "$mount" != / ] || fail "其他容器 $other 挂载了根目录"
      case "$mount" in "$BASE_DIR"|"$BASE_DIR/data"|"$BASE_DIR/data/"*|"$BASE_DIR/.env") fail "其他容器 $other 使用此部署的文件：$mount" ;; esac
      case "$BASE_DIR/data/" in "$mount/"*) fail "其他容器 $other 挂载了数据目录的父目录：$mount" ;; esac
    done <<EOF
$mounts
EOF
  done
}

echo "部署目录：$BASE_DIR ($ARCH)"
echo "计划移除容器：${owned_ids:-无}"
echo "项目网络：${networks:-无}（仅移除无连接的专属网络）"
if [ "$keep_images" -eq 1 ]; then echo "保留镜像"; else
  for service in $services; do echo "候选镜像：requirements-manager-$service:$ARCH（未被使用时删除）"; done
fi
if [ "$purge_data" -eq 1 ]; then
  assert_data_paths
  assert_no_external_mounts
  echo "彻底卸载：将 data/ 和 .env 移至同级独立冷备份；保留交付文件。"
else
  echo "保留 data/ 和 .env"
fi
[ "$dry_run" -eq 0 ] || { echo "预览结束，未执行任何变更。"; exit 0; }

if [ "$purge_data" -eq 1 ]; then
  echo "请输入 PURGE 确认移除当前部署中的账户、项目、评审及模型配置："
  IFS= read -r confirmation || fail "未确认，已取消"
  [ "$confirmation" = PURGE ] || fail "未确认，已取消"
fi
# Re-check ownership after interactive confirmation.
get_owned
owned_ids=$ids
for group in "api worker web" "opencode redis postgres"; do
  for id in $owned_ids; do
    assert_owner "$id"
    case " $group " in *" $service "*) docker stop "$id"; docker rm "$id" ;; esac
  done
  # Refresh IDs for the next group (removed IDs cannot be inspected again).
  get_owned
  owned_ids=$ids
done
[ -z "$owned_ids" ] || fail "仍存在项目容器，拒绝继续卸载"
for network in $networks; do
  case "$network" in requirements-manager_default|requirements-manager_matrix-proxy)
    attached=$(docker network inspect --format '{{len .Containers}}' "$network") || fail "无法检查网络 $network"
    if [ "$attached" = 0 ]; then docker network rm "$network"; else echo "保留正在使用的网络：$network"; fi ;;
  *) echo "保留未知网络：$network" ;;
  esac
done
if [ "$purge_data" -eq 1 ]; then
  # A stopped physical backup is a rename, not a recursive delete. This preserves
  # PostgreSQL permissions, hidden files, and all legacy data without extra space.
  assert_data_paths
  assert_no_external_mounts
  runtime_data=0
  if [ -d "$BASE_DIR/data" ]; then
    for item in "$BASE_DIR/data/"* "$BASE_DIR/data/".[!.]* "$BASE_DIR/data/"..?*; do
      [ -e "$item" ] || [ -L "$item" ] || continue
      if [ "$item" != "$BASE_DIR/data/opencode-config" ] || [ -L "$item" ] || [ ! -d "$item" ]; then runtime_data=1; break; fi
      for config_item in "$item/"* "$item/".[!.]* "$item/"..?*; do
        [ -e "$config_item" ] || [ -L "$config_item" ] || continue
        [ "$config_item" = "$item/opencode.json.example" ] && [ ! -L "$config_item" ] || { runtime_data=1; break; }
      done
    done
  fi
  if [ "$runtime_data" -eq 1 ] || [ -e "$BASE_DIR/.env" ]; then
    umask 077
    parent=$(dirname "$BASE_DIR")
    backup=$(mktemp -d "$parent/requirements-manager-uninstall-backup-XXXXXX")
    echo "冷备份目录：$backup"
    # Keep the packaged sample configuration so install.sh can be run again.
    example="$BASE_DIR/data/opencode-config/opencode.json.example"
    if [ -f "$example" ] && [ ! -L "$example" ] && [ ! -L "$BASE_DIR/data/opencode-config" ]; then
      cp "$example" "$backup/opencode.json.example"
    fi
    [ ! -e "$BASE_DIR/data" ] || mv -T -- "$BASE_DIR/data" "$backup/data"
    [ ! -e "$BASE_DIR/.env" ] || mv -T -- "$BASE_DIR/.env" "$backup/.env"
    if [ -f "$backup/opencode.json.example" ]; then
      mkdir -p "$BASE_DIR/data/opencode-config"
      cp "$backup/opencode.json.example" "$BASE_DIR/data/opencode-config/opencode.json.example"
    fi
    echo "业务数据已移出部署目录；冷备份保留于：$backup"
  fi
fi
if [ "$keep_images" -eq 0 ]; then
  for service in $services; do
    tag="requirements-manager-$service:$ARCH"
    present=$(docker image ls --filter "reference=$tag" --format '{{.ID}}') || fail "无法查询镜像 $tag"
    [ -n "$present" ] || continue
    users=$(docker ps -aq --filter "ancestor=$tag") || fail "无法确认镜像使用情况 $tag"
    if [ -n "$users" ]; then echo "保留被其他容器使用的镜像：$tag"; continue; fi
    docker image rm "$tag"
  done
fi
echo "卸载完成。交付包、管理脚本和备份均保留。"
