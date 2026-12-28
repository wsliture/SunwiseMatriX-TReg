# Matrix 测试需求管理工具

面向测试需求生成与评审的一体化管理工具。系统支持上传 DOCX 源文档、调用 OpenCode 执行 Matrix Phase 2、实时查看生成进度、在线预览源文档、维护双向追溯关系、完成内容质量评估并导出评审结果。

## 功能概览

- 本地账号登录、管理员密码修改和角色权限控制。
- 通过 ZIP 压缩包新建项目，压缩包内仅允许包含 DOCX 源文档。
- 调用 OpenCode `/matrix-phase2` 生成第三方测试需求。
- 实时显示阶段进度、章节状态和结构化运行日志。
- 使用 `docx-preview` 在线预览 DOCX，并通过 OOXML 解析生成文档目录。
- 查看源文档章节与第三方测试需求之间的双向追溯关系。
- 按章节或功能叶子进行内容质量评估。
- 下载第三方测试需求 DOCX，导出测试需求评审报告。
- 管理员可编辑 OpenCode JSON 配置并自动重启 OpenCode 服务。

## 系统架构

| 组件 | 技术 | 默认端口 | 作用 |
| --- | --- | ---: | --- |
| Web | React、TypeScript、Vite、Ant Design、Nginx | `8080`（开发Compose）/`8089`（ARM离线） | 项目管理、生成进度、文档预览、评审及API统一入口 |
| API | NestJS、Fastify、Prisma | `3000` | 认证、项目、评审、追溯、下载和系统设置接口 |
| Worker | Node.js、BullMQ、OpenCode SDK | 无 | Phase 2任务执行、事件处理和DOCX结构索引 |
| OpenCode | OpenCode Server + Matrix插件 | 容器内`4096` | 执行 `/matrix-phase2` |
| PostgreSQL | PostgreSQL 16 | `5432` | 项目、任务、评审、目录和追溯数据 |
| Redis | Redis 7 | 仅容器网络 | BullMQ任务队列 |

## 目录结构

```text
requirements-manager/
├── apps/
│   ├── api/                 # NestJS API、Prisma模型和模板
│   ├── web/                 # React前端
│   └── worker/              # Phase 2任务和DOCX索引Worker
├── docker/
│   ├── app.Dockerfile       # API、Web、Worker多阶段镜像
│   ├── opencode.Dockerfile  # OpenCode与Matrix插件镜像
│   └── opencode-entrypoint.sh
├── docker-compose.yml
├── .env.example
└── package.json
```

## 环境要求

推荐使用 Docker Compose 部署，避免本机分别配置 PostgreSQL、Redis、OpenCode 和共享项目目录。

- Docker Desktop或Docker Engine 24+
- Docker Compose v2
- 至少8 GB可用内存，推荐16 GB
- 首次构建时能够访问Docker Hub和npm仓库
- 本地执行Node.js命令时需要Node.js 22+、npm 10+

## 快速启动

### 1. 准备环境变量

PowerShell：

```powershell
Copy-Item .env.example .env
```

Bash：

```bash
cp .env.example .env
```

至少修改以下配置：

```dotenv
JWT_SECRET=请替换为至少32字符的随机字符串
ADMIN_USERNAME=admin
ADMIN_PASSWORD=请替换为强密码
OPENCODE_USERNAME=opencode
OPENCODE_PASSWORD=请替换为强密码
DEEPSEEK_API_KEY=你的DeepSeek密钥
```

不要提交 `.env`。该文件已被Git忽略，但仍应确认其中不包含可公开的密钥。

### 2. 构建并启动全部服务

```bash
docker compose up --build -d
```

首次启动时API容器会自动执行Prisma迁移并创建管理员账号，无需手动运行种子脚本。

### 3. 检查服务状态

```bash
docker compose ps
docker compose logs --tail=100 api worker opencode
```

所有核心服务应显示为 `Up`。随后访问：

- 管理界面：<http://localhost:8080>
- API：<http://localhost:3000/api>

使用 `.env` 中的 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD` 登录。

## Docker组件构建与部署

生产镜像中的Web由Nginx提供静态页面，并将同源 `/api/` 请求代理到API服务。开发Compose仍保留API、PostgreSQL调试端口；ARM离线Compose只向宿主机发布Web的 `8089` 端口。

### 构建全部或单个组件

```bash
docker compose build
docker compose build web
docker compose build api
docker compose build worker
docker compose build opencode
```

### 更新组件

修改代码后，应重新构建镜像并通过Compose替换容器，不要使用 `docker cp`：

```bash
docker compose build api web
docker compose up -d api web

docker compose build worker opencode
docker compose up -d worker opencode
```

### 使用网络代理构建

PowerShell：

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7897"
$env:HTTPS_PROXY = "http://127.0.0.1:7897"

docker compose build `
  --build-arg HTTP_PROXY=http://host.docker.internal:7897 `
  --build-arg HTTPS_PROXY=http://host.docker.internal:7897
```

Bash：

```bash
export http_proxy=http://127.0.0.1:7897
export https_proxy=http://127.0.0.1:7897
export all_proxy=socks5://127.0.0.1:7897

docker compose build \
  --build-arg HTTP_PROXY=http://host.docker.internal:7897 \
  --build-arg HTTPS_PROXY=http://host.docker.internal:7897
```

### 日志与服务管理

```bash
docker compose logs -f api
docker compose logs -f worker
docker compose logs -f opencode
docker compose logs -f web

# 停止但保留数据
docker compose down

# 删除容器及全部卷数据
docker compose down -v
```

> `down -v` 会删除数据库、项目文件和OpenCode配置，无法恢复。

## 本地开发

### 安装、构建与测试

```bash
npm install
npm run db:generate

npm --workspace @matrix/api run build
npm --workspace @matrix/worker run build
npm --workspace @matrix/web run build

# 构建全部工作区
npm run build

# 运行全部测试
npm test

# 检查 API、Worker 源码和测试的 TypeScript 类型（Web 测试类型检查包含在 Web 构建中）
npx tsc -p apps/api/tsconfig.json
npx tsc -p apps/worker/tsconfig.json

# 运行单个测试文件
npx vitest run apps/api/tests/archive.test.ts
```

### 前端热更新

推荐让API及基础设施运行在Docker中，只在宿主机启动Vite：

```bash
docker compose up -d postgres redis opencode api worker
npm run dev:web
```

访问 <http://localhost:5173>。Vite会将 `/api` 代理到本机的 `3000` 端口。

### API与Worker开发

API和Worker依赖PostgreSQL、Redis、OpenCode及同一份项目目录。本地启动前需要将容器主机名改为宿主机可访问地址：

```dotenv
DATABASE_URL=postgresql://matrix:matrix@localhost:5432/matrix_requirements
REDIS_URL=redis://localhost:6379
OPENCODE_URL=http://localhost:4096
PROJECTS_ROOT=D:/your-local-projects
WEB_ORIGIN=http://localhost:5173
```

默认Compose没有向宿主机暴露Redis和OpenCode端口，因此完整API/Worker联调推荐在容器内进行。仅编译和单元测试时不需要启动全部服务。

## AMD64 / ARM64 离线部署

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

启动后以管理员登录 Web，通过「设置 → 模型配置」配置模型服务，无需编辑 JSON 文件。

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




支持 Windows / Linux 构建 AMD64（x86-64）和 ARM64 离线包。构建机需要 Docker Buildx、curl、tar，Windows 使用 PowerShell，Linux 使用 Bash 和 Python 3，能访问 Docker Hub、npm 和 GitHub。跨架构构建要求目标架构执行支持（例如 QEMU）。Linux 离线服务器无需预装 Compose；Windows 使用 Docker Desktop Linux 容器模式和自带 Compose。

当前使用共享项目文件系统，不部署MinIO。旧版离线部署请从新包目录执行 `./upgrade.sh /旧部署目录`；脚本保留旧数据和配置。

### 1. 在x86开发机生成离线包

在PowerShell中执行：

```powershell
cd requirements-manager
./scripts/build-arm64-offline.ps1
```

首次打包使用上述完整构建命令。后续本地PostgreSQL、Redis第三方镜像齐全时，可执行
`./scripts/build-arm64-offline.ps1 -ReuseLocalThirdPartyImages`，仍会构建最新应用代码。
`-SkipBuild` 仅适用于应用镜像已构建且代码未变的继续打包场景，
更新代码后不要使用它。

如需使用代理，先为当前终端设置代理环境变量，Docker Desktop也需要配置可访问的构建代理：

```powershell
./scripts/build-arm64-offline.ps1 -HostProxyUrl "http://127.0.0.1:7897"
```

脚本会把按版本下载的对应架构的 Linux Docker Compose 二进制缓存到 `release/download-cache/`。后续使用相同
`ComposeVersion` 构建时直接复用缓存，不再重复访问GitHub；切换版本会自动使用新的缓存文件。如需
忽略现有缓存并重新下载，可执行：

```powershell
./scripts/build-arm64-offline.ps1 -RefreshDownloads
```

可通过 `-DownloadCacheDirectory` 指定其他持久缓存目录；相对路径以仓库目录为基准，也可传入绝对路径。

脚本会同时生成目录 `release/SunwiseMatriX-TReg-arm64-offline/` 和可直接交付的 `release/SunwiseMatriX-TReg-arm64-offline.tar.gz`，其中包含ARM64镜像归档、Compose二进制、校验文件和服务器脚本。

### 2. 在离线服务器安装

```bash
tar -xf SunwiseMatriX-TReg-arm64-offline.tar.gz
cd SunwiseMatriX-TReg-arm64-offline
chmod +x install.sh
./install.sh
```

编辑 `.env`，将 `WEB_ORIGIN` 设置为服务器实际地址和端口，例如 `http://192.168.1.100:8089`，并替换全部默认密码。随后启动：

```bash
vi .env
./start.sh
./status.sh
```

浏览器访问 `http://服务器IP:8089`，以管理员登录后打开「设置 → 模型配置」，填写模型服务地址、模型名称及 API Key，测试连接并保存。ARM离线配置只发布 `8089:80`，API、PostgreSQL、Redis和OpenCode不映射宿主机端口。

### 3. 离线服务运维

```bash
./logs.sh             # 所有实时日志
./logs.sh worker      # Worker日志
./logs.sh opencode    # OpenCode与模型调用日志
./stop.sh             # 停止并保留数据
./start.sh            # 重新启动
```

部署数据保存在离线包目录下的 `data/`。详细说明见离线包中的 `README-OFFLINE.md`。

### 需求版本历史冲突修复

若变更分析接口报告 `RequirementRevision_projectId_sequence_key` 或 Prisma `P2002`，先停止 Worker，备份数据库和项目卷，再对目标项目执行只读检查：

```bash
docker compose stop worker
docker compose run --rm worker npm --workspace @matrix/worker run repair:requirement-history -- <projectId>
```

确认输出显示项目为“单个 `PUBLISHED V1` 且无基线”，且编辑回滚备份与版本快照完整后，显式执行修复：

```bash
docker compose run --rm worker npm --workspace @matrix/worker run repair:requirement-history -- <projectId> --apply
docker compose start worker
```

工具会把编辑前备份重建为迁移基线 V1、将当前编辑结果规范化为 V2，并输出安全备份目录。前置检查失败时不会修改数据；执行中失败会尝试自动回滚。若提示回滚失败，应保持服务停止并从安全备份恢复。

### 4. 一键升级且保留服务器数据

将新版离线包解压到独立目录，不要覆盖旧部署目录，然后从新版目录运行：

```bash
./upgrade.sh /opt/requirements-manager-arm64-offline
```

升级脚本会在数据库迁移前自动生成PostgreSQL逻辑备份和完整持久化数据归档，保留旧部署的 `data/`、`.env` 与OpenCode配置，再导入镜像并启动、检查全部核心服务。备份默认位于旧部署目录同级的 `requirements-manager-backups/时间戳/`。完整升级、验收和回滚说明见离线包中的 `README-OFFLINE.md`。

```bash
npm run dev:api
npm run dev:worker
npm run dev:web

# 或并行启动
npm run dev
```

## 使用说明

### 1. 新建项目

1. 登录后点击“新建项目”。
2. 输入项目名称。
3. 上传ZIP源文档包。
4. 点击确认，系统完成解压、DOCX校验和目录解析。

ZIP规则：

- 至少包含一个 `.docx` 文件。
- 可以包含目录。
- 所有普通文件必须为 `.docx`，扩展名不区分大小写。
- 禁止 `.doc`、`.pdf`、图片、`.matrix`、隐藏系统文件和其他格式。
- 系统会阻止Zip Slip、符号链接逃逸、超限文件和压缩炸弹。

通过项目管理页面新建项目后，项目进入 `IMPORTING`，文档索引成功后自动创建并提交 Phase 2 生成任务；不会复用压缩包中的历史 `.matrix` 数据。已有项目更换源文档后仍需手动执行。旧版 ZIP 导入 API 保留原有待执行行为。

### 2. 生成测试需求

1. 在项目管理页面新建项目，导入成功后自动排队执行。
2. 对已有待执行项目，可手动点击“开始执行”。
3. 页面通过SSE实时显示队列、OpenCode会话、prepare/finalize阶段、章节状态和错误。
4. 如需停止任务，点击“终止生成”。
5. 全部必需工件有效后，项目进入 `READY_FOR_REVIEW`。

完成状态不仅依赖OpenCode会话结束，还会校验对应最终JSON以及 `.matrix/reports/phase2-test-requirements.docx` 是否实际存在。

### 3. 评审测试需求

评审页主要分为：

- 左侧：源DOCX在线预览。
- 右侧：按Phase 2最终文档格式渲染的第三方测试需求。

将鼠标移到两侧边缘可打开对应目录。目录支持章节定位、展开折叠和追溯关系查看。点击追溯来源可切换源文档并定位章节；点击源章节关联项可跳转到测试需求章节或TR。

内容质量评分公式：

```text
综合分 = 准确性 × 40% + 覆盖性 × 35% + 可测试性 × 25%
```

Reviewer可以填写修改建议。评分按可评估章节独立保存，不对父标题或单个处理TR重复评分。

### 4. 下载与导出

- “下载第三方测试需求”：下载项目生成的Phase 2 DOCX。
- “导出评审报告”：全部可评估节点完成评审后才可导出；缺失时页面会列出未评审章节。

### 5. 系统设置

管理员可在项目列表右上角打开“设置”。

#### 修改密码

输入当前密码和新密码。修改成功后所有刷新令牌会被撤销，当前会话退出，需要使用新密码重新登录。

#### 模型配置

管理员在「设置 → 模型配置」中填写三个字段：

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| URL | `https://api.deepseek.com/v1` | OpenAI Chat Completions 兼容 API 基础地址，不含 `/chat/completions`；内网地址必须从 API 与 OpenCode 容器均可访问 |
| Model Name | `deepseek-chat` | 服务提供的实际模型 ID，支持含 `/` 的模型名称 |
| API Key | `sk-...` | 无认证服务可留空；同一地址留空保留原密钥，换地址不复用，可显式清除 |

「测试连接」使用不含业务资料的最小工具调用请求校验模型，可能产生少量模型调用费用。「保存并应用」会再次验证模型，保留 Matrix 插件与非模型配置，在 OpenCode 1.18.18 的配置中生成 `matrix-custom`（`@ai-sdk/openai-compatible`）Provider，并将 `model` 与 `small_model` 指向该模型。新模型缺乏上下文元数据时采用 32768 context / 4096 output 的运行默认值，而非模型实际能力保证；同地址同模型已有的有效限制会保留。超过该默认范围的专项配置由运维人员调整底层模型限制。

保存时拒绝已有排队或运行中的 Phase 2 任务，应用期间新启动的任务等待配置锁。系统原子写入共享卷中的 `opencode.json`、重启 OpenCode 子进程并检查模型是否注册；应用失败时自动尝试恢复原配置。旧内置 Provider、不兼容的高级配置在首次保存前仍然生效，不会在升级时自动覆盖。

API 不返回已保存的明文密钥，配置文件及离线备份仍可能包含密钥，须限制文件权限并避免提交到 Git。使用 HTTPS 的管理入口保护输入的凭据。

## 关键环境变量

| 变量 | 说明 | 示例/默认值 |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL连接串 | `postgresql://matrix:matrix@postgres:5432/matrix_requirements` |
| `REDIS_URL` | Redis连接串 | `redis://redis:6379` |
| `JWT_SECRET` | 登录令牌签名密钥 | 至少32字符 |
| `ADMIN_USERNAME` | 初始管理员名 | `admin` |
| `ADMIN_PASSWORD` | 初始管理员密码 | 必须修改 |
| `OPENCODE_URL` | OpenCode服务地址 | `http://opencode:4096` |
| `OPENCODE_USERNAME` | OpenCode Basic Auth账号 | `opencode` |
| `OPENCODE_PASSWORD` | OpenCode Basic Auth密码 | 必须修改 |
| `PROJECTS_ROOT` | 项目共享目录 | `/data/projects` |
| `WEB_ORIGIN` | 允许携带Cookie的前端来源 | `http://localhost:5173` |
| `COOKIE_NAME` | 登录 Cookie 名称，未设置或留空时使用默认值。同一主机不同端口的部署应分别设置，例如 `matrix_a_access_token` 和 `matrix_b_access_token`。改名后需重新创建 API 容器并重新登录 | `access_token` |
| `COOKIE_SECURE` | 是否仅通过HTTPS发送登录Cookie；HTTP部署必须为`false` | `false` |
| `PHASE2_CONCURRENCY` | Worker并发任务数 | `2` |
| `MAX_ARCHIVE_BYTES` | ZIP上传大小上限 | `1073741824` |
| `MAX_EXTRACTED_BYTES` | 解压后总大小上限 | `5368709120` |
| `MAX_ARCHIVE_FILES` | ZIP文件数量上限 | `10000` |
| `DEEPSEEK_API_KEY` | 默认DeepSeek模型密钥 | 无默认值 |

## 数据卷

| 卷 | 内容 |
| --- | --- |
| `postgres-data` | 数据库数据 |
| `redis-data` | 队列数据 |
| `projects` | 源文档和项目 `.matrix` 工件 |
| `opencode-config` | OpenCode运行配置和重启信号 |

## 常见问题

### 页面无法访问

```bash
docker compose ps
docker compose logs --tail=100 web api
```

确认 `web` 映射了 `8080:80`，并访问 <http://localhost:8080>。

### 登录失败

- 首次启动确认API日志中出现“管理员已创建”。
- 使用 `.env` 中的管理员账号密码。
- 如果已通过设置修改密码，应使用修改后的密码，而不是 `.env` 旧值。

### 项目生成一直没有进度

```bash
docker compose logs -f worker opencode
```

重点检查OpenCode是否监听 `4096`、Provider密钥是否有效、Worker与OpenCode认证是否一致，以及是否存在旧任务。

### 模型配置保存失败

- 有 `QUEUED` 或 `RUNNING` 的Phase 2任务时，必须先终止任务。
- 检查模型 API 基础地址、模型名称、密钥和 Tool Calling 兼容性。不要将容器内的 `localhost` 误认为宿主机地址。
- 应用失败时系统会尝试恢复旧配置；若恢复检查也失败，联系管理员处理。
- 查看 `docker compose logs -f opencode api` 获取重启错误。

### Docker Hub或npm连接失败

按“使用网络代理构建”配置宿主机代理和Docker构建参数。容器访问宿主机代理时应使用 `host.docker.internal`，而不是 `127.0.0.1`。

## 安全建议

- 首次启动后立即修改管理员和OpenCode密码。
- 使用随机且足够长的 `JWT_SECRET`。
- 不要提交 `.env`、OpenCode配置卷或项目源文档。
- 生产环境不要直接暴露PostgreSQL和API端口，应通过反向代理和访问控制发布服务。
- 定期备份 `postgres-data`、`projects` 和 `opencode-config`。
