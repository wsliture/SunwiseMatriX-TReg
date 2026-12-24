# SunwiseMatriX-TReg AMD64 / ARM64 离线部署

## 服务器要求

- Linux AMD64/x86_64 或 ARM64/aarch64
- Windows Docker Desktop（Linux 容器模式），使用 Docker Compose 及系统 Windows PowerShell；Docker Engine 架构须与包一致
- Docker Engine 24或更高版本
- 至少8GB内存和30GB可用磁盘空间
- 外部防火墙仅需放行TCP `8089`
- 能访问内部模型服务；运行过程不需要访问互联网

## Windows / Linux 构建机打包

### 双架构快速开始

Windows 构建（在 requirements-manager 目录）：

```bat
scripts\build-amd64-offline.bat
scripts\build-arm64-offline.bat
```

Linux 构建（原生 Bash，无需安装 PowerShell）：

```bash
bash scripts/build-amd64-offline.sh
bash scripts/build-arm64-offline.sh
```

Linux 两个入口复用 build-offline.sh，仅依赖 Bash、Docker Buildx、curl、tar、Python 3（标准库）及常见 Linux 系统工具；Windows 入口仍使用 build-offline.ps1。两者均支持代理、缓存、复用镜像和跳过构建。

Linux 示例：bash scripts/build-amd64-offline.sh --reuse-local-third-party-images；使用 --help 查看参数，原 PowerShell 风格参数名也兼容。 Linux 代理须能被 Docker 构建容器访问；本机代理需监听可达的宿主机接口，而非仅监听 127.0.0.1。
构建产物为 release/SunwiseMatriX-TReg-amd64-offline.tar.gz 和 release/SunwiseMatriX-TReg-arm64-offline.tar.gz。
每个包都含 Linux Shell 与 Windows BAT 运维脚本，Windows 使用 Docker Desktop 自带的 Compose；Linux 使用随包提供的 Compose。
下文 ARM64 示例只需替换架构后缀即可用于 AMD64。

Windows 离线安装（AMD64 示例）：

```bat
tar -xf SunwiseMatriX-TReg-amd64-offline.tar.gz
cd SunwiseMatriX-TReg-amd64-offline
install.bat
notepad .env
start.bat
status.bat
logs.bat worker
stop.bat
compose.bat ps
```

启动后以管理员登录 Web，打开「设置 → 模型配置」，填写 URL、Model Name、API Key，测试连接并保存应用。

Windows 升级：从新版独立解压目录执行 `upgrade.bat "D:\旧部署目录"`。
仅支持同架构原地升级；旧 ARM64 部署路径及镜像标签继续兼容。升级备份和回滚原则与 Linux 一致，Windows 使用 Docker 容器内 tar 处理持久化数据归档。

### 安全卸载（Windows / Linux）

默认卸载仅移除当前部署的容器、专属空闲网络和未被其他容器使用的对应架构镜像，保留 data/、.env、离线包及脚本。

| 模式 | Linux | Windows |
|---|---|---|
| 标准卸载 | ./uninstall.sh | uninstall.bat |
| 保留镜像 | ./uninstall.sh --keep-images | uninstall.bat --keep-images |
| 彻底卸载 | ./uninstall.sh --purge-data | uninstall.bat --purge-data |
| 预览 | ./uninstall.sh --dry-run | uninstall.bat --dry-run |

选项可以组合，例如 --purge-data --dry-run 只预览彻底卸载。彻底卸载必须手工输入 PURGE；停止容器后，将整个 data/ 和 .env 移至部署目录同级的 requirements-manager-uninstall-backup-* 冷备份目录（保留原文件、权限和遗留数据），而非直接递归删除。备份可能包含密钥和业务资料，请妥善保护。此操作不会清除历史备份，也不会立即释放备份中的磁盘空间；确认无需恢复后由管理员单独处理备份。交付包中的配置示例保留，以便再次安装。如果仅卸载镜像，可重新运行 install 再启动。目录级冷备份需在同一文件系统内完成；路径或挂载异常会终止卸载。

卸载脚本使用容器的 Compose 部署目录和配置文件标签校验归属，不执行全局 Docker 清理；如同名项目属于另一目录、其他容器仍引用部署数据或停服失败，将拒绝清除数据。




首次构建时，在 `requirements-manager` 目录执行：

```powershell
.\scripts\build-arm64-offline.ps1
```

离线包包含Web、API、Worker、OpenCode、PostgreSQL、Redis六个服务，文件使用共享目录存储。

### 更新代码后构建离线包（推荐）

如果本地已有两个 `requirements-manager-postgres:arm64`、
`requirements-manager-redis:arm64` 镜像，可在
`requirements-manager` 目录执行：

```powershell
.\scripts\build-arm64-offline.ps1 -ReuseLocalThirdPartyImages
```

该命令会从当前代码重新构建API、Worker、Web、OpenCode四个应用镜像，再生成离线包，
确保代码更新进入交付镜像。`-ReuseLocalThirdPartyImages` 只复用本地PostgreSQL、Redis
第三方镜像，不会跳过应用镜像构建。脚本会检查镜像的ARM64架构；
缺失镜像、架构不匹配会报错。
本地镜像应来自可信来源；Compose二进制已缓存时会自动复用。

### 应用镜像已构建完成后继续打包

仅当四个应用镜像已成功构建，且此后没有修改代码或构建配置时，才可执行：

```powershell
.\scripts\build-arm64-offline.ps1 -SkipBuild -ReuseLocalThirdPartyImages
```

`-SkipBuild` 跳过四个应用镜像的构建，直接将本机已有镜像打包，**不会把新的代码修改
构建进镜像**。修改代码后请使用上面的推荐命令，不要添加 `-SkipBuild`。
仅使用 `-SkipBuild` 仍会构建第三方镜像；是否复用第三方镜像由
`-ReuseLocalThirdPartyImages` 单独控制。

## 安装

```bash
tar -xf SunwiseMatriX-TReg-arm64-offline.tar.gz
cd SunwiseMatriX-TReg-arm64-offline
chmod +x install.sh
./install.sh
```

安装脚本会校验文件、导入对应架构镜像并创建数据目录。首次执行后必须编辑：

```bash
vi .env
```

将 `.env` 中所有 `replace-with` 值替换为强密码，并把 `WEB_ORIGIN` 改为服务器实际地址，例如：

```dotenv
WEB_ORIGIN=http://192.168.1.100:8089
COOKIE_SECURE=false
COOKIE_NAME=access_token
```

同一主机名或 IP 下的不同端口共享 Cookie。多套部署请在各自的 `.env` 中设置不同的 `COOKIE_NAME`，例如 8089 使用 `matrix_a_access_token`，19520 使用 `matrix_b_access_token`。未设置或留空时默认使用 `access_token`。改名后需重新创建 API 容器并重新登录。

离线服务器当前通过HTTP的`8089`端口访问，因此必须保持`COOKIE_SECURE=false`。后续配置HTTPS反向代理后再改为`true`。

启动服务后，以管理员登录 Web，打开「设置 → 模型配置」，填写 OpenAI 兼容 API 基础地址（例如 `http://model.intra:8000/v1`）、模型名称和 API Key（无认证可留空），测试连接并保存应用。模型地址须从 API 与 OpenCode 容器均可达。系统自动维护 `data/opencode-config/opencode.json`、Matrix 插件及重启信号；无需手动编辑 JSON。升级时原有配置保留不变，内置或其他 Provider 需重新填写三个字段才会切换。

模型需支持 Chat Completions 及工具调用。「测试连接」发送合成探测请求，不会包含项目数据，可能产生少量模型调用费用。配置文件和备份中可能包含密钥，请限制访问权限。

## 启动与维护

```bash
./start.sh          # 校验配置并启动
./status.sh         # 查看容器状态
./logs.sh           # 查看全部实时日志
./logs.sh worker    # 仅查看生成任务日志
./stop.sh           # 停止服务并保留数据
```

启动后访问 `http://服务器IP:8089`。API、PostgreSQL、Redis和OpenCode均只在容器内部网络通信，不应在防火墙上开放对应端口。

## 数据与备份

全部持久化数据位于部署目录的 `data/`：

- `data/postgres`：账号、项目和评审数据
- `data/redis`：任务队列
- `data/projects`：上传文件、源文档、导出文件、历史快照及Matrix运行工件
- `data/opencode-config`：OpenCode运行配置

备份前建议执行 `./stop.sh`，然后整体备份 `data/` 和 `.env`。

## 一键安全升级

升级脚本必须从**新版本离线包的解压目录**执行，并把当前正在运行的旧部署目录作为参数。不要把新包直接解压覆盖到旧目录。

例如旧版本位于 `/opt/requirements-manager-arm64-offline`：

```bash
mkdir -p /opt/requirements-manager-new
tar -xf SunwiseMatriX-TReg-arm64-offline.tar.gz -C /opt/requirements-manager-new
cd /opt/requirements-manager-new/SunwiseMatriX-TReg-arm64-offline
chmod +x ./*.sh bin/docker-compose
./upgrade.sh /opt/requirements-manager-arm64-offline
```

脚本会自动完成：

1. 校验新离线包的SHA256。
2. 在旧PostgreSQL仍运行时生成一致的 `pg_dump` 逻辑备份。
3. 导入新版本镜像。
4. 使用旧Compose停止旧容器（包括旧MinIO），但不删除数据卷或宿主机数据。
5. 归档旧部署的整个 `data/` 和 `.env`。
6. 仅更新Compose、管理脚本和运行文件，保留旧 `.env`、项目数据和OpenCode配置。
7. 启动新版；API启动时自动执行数据库迁移。
8. 等待PostgreSQL、Redis、OpenCode健康，且API、Worker、Web均正常运行。

新版不再部署或打包MinIO。旧 `.env` 中的 `MINIO_*` 变量可保留，不影响新版启动；旧 `data/minio` 会完整备份并原样保留，无需手动清理。升级不会删除旧MinIO镜像，以便回退。

升级必须使用新包中的 `upgrade.sh`，不要运行旧目录遗留的升级脚本，也不要提前覆盖旧Compose；旧配置用于停止包括MinIO在内的旧服务。

备份默认写入旧部署目录的同级目录：

```text
/opt/requirements-manager-backups/YYYYMMDD-HHMMSS/
├── matrix_requirements.dump
├── persistent-data.tar.gz
├── BACKUP-SHA256SUMS
├── previous-docker-compose.yml
└── previous-manifest.json（旧包存在时）
```

升级完成后必须人工核对：

- 原账号可以登录。
- 原项目、源DOCX和评审数据仍存在。
- `data/projects` 中的 `.matrix/data`、`.matrix/reports` 工件完整。
- 已上传文件和导出文件可以访问。
- 新建一个小任务可以正常生成。

Web入口和版本标记使用禁止缓存响应头；页面还会在每60秒、重新获得焦点及从后台恢复时检查部署版本，发现新版本后自动刷新。首次部署包含该能力的版本时，升级前已经打开的旧页面尚无版本检测代码，需要人工刷新一次；此后的升级无需用户手动清理浏览器缓存。

### 升级失败与回滚

脚本在数据库备份失败时不会停服；在持久化归档完成前也不会替换运行配置。若新版启动失败，先查看：

```bash
/opt/requirements-manager-arm64-offline/status.sh
/opt/requirements-manager-arm64-offline/logs.sh api worker opencode web
```

需要回滚时先停止服务，并保存失败现场：

```bash
cd /opt/requirements-manager-arm64-offline
./stop.sh
mv data data.failed-upgrade
mkdir data
docker run --rm --user 0:0 --entrypoint tar \
  -v "$PWD:/target" \
  -v /opt/requirements-manager-backups/YYYYMMDD-HHMMSS:/backup:ro \
  requirements-manager-postgres:arm64 \
  -xzpf /backup/persistent-data.tar.gz -C /target
cp /opt/requirements-manager-backups/YYYYMMDD-HHMMSS/previous-docker-compose.yml docker-compose.yml
```

随后重新加载旧版本离线包中的镜像并执行 `./start.sh`。只有在物理数据无法正常启动时，才应使用 `matrix_requirements.dump` 重建数据库；不要在仍有可用物理备份时直接执行带 `--clean` 的恢复。

如果旧版升级脚本在更新 `bin/docker-compose` 时提示 `Text file busy`，表示Linux拒绝直接覆盖刚执行过的二进制，并不表示数据损坏。新版脚本已改为同目录临时文件加原子重命名。对于已经停在该错误位置的部署，可先用仍完好的旧脚本恢复服务：

```bash
/旧部署目录/start.sh
```

然后换用包含修复后 `upgrade.sh` 的离线包重新升级。不要删除旧部署的 `data/`；上一次失败产生的备份可以继续保留。

### 禁止操作

升级期间不要执行：

```bash
docker compose down -v
docker volume prune
rm -rf data
```

也不要覆盖旧部署中的 `.env` 或 `data/opencode-config/opencode.json`。

## 故障排查

- **8089被占用**：执行 `ss -ltnp | grep 8089` 查找占用进程。
- **页面无法访问**：执行 `./status.sh` 和 `./logs.sh web api`。
- **任务不运行**：执行 `./logs.sh worker opencode`，检查内网模型地址、模型ID和Key。
- **镜像缺失**：重新执行 `./install.sh`，不得在离线服务器上执行在线拉取。
- **确认端口暴露**：执行 `docker ps`，只有Web容器应显示 `0.0.0.0:8089->80/tcp`。
