# Phase 2 在线编辑与确定性重建

Phase 2 编辑器直接修改项目 `.matrix/data/*.raw.json`，随后调用 Matrix runner 的确定性 finalize，整个过程不会创建 OpenCode session，也不会请求模型。

## 服务

OpenCode 容器入口会同时启动：

- OpenCode：`4096`
- 基于 Node.js 22 的 Matrix deterministic runner：`4097`（仅容器网络内部使用）

API 和 worker 使用 `MATRIX_PHASE2_RUNNER_URL=http://opencode:4097`。runner 使用与 OpenCode 相同的 Basic Auth，并拒绝 `/data/projects` 之外的目录以及非白名单 workflow mode。

升级后必须重新构建 `matrix-opencode`、`api`、`worker`、`web` 镜像，并执行 Prisma migration：

```bash
docker compose build opencode api worker web
docker compose run --rm api npm run db:migrate
docker compose up -d
```

ARM64 离线包需包含 Matrix 的 `dist/index.js` 和 `dist/direct-phase2-runner.js`。
runner 不再依赖目标机上的 Bun JavaScript 运行时，因此支持 ARM64 64 KB 页内核。镜像构建仍可使用 Bun 作为构建工具，但发布门禁必须使用 Node 启动 runner 并通过 `4097/health` 检查。

## 数据安全

每次编辑前，worker 将 `.matrix/data` 和 `.matrix/reports` 备份到：

```text
.matrix/history/rollback/<runId>/
```

重建失败时恢复文件并重新建立数据库索引。成功发布的不可变版本保存到 `.matrix/history/revisions/<revisionId>/`。成功前项目状态为 `REBUILDING`，界面禁止再次编辑、评审和下载。TR 删除仅从当前索引移除，历史 Review/AuditLog 不物理删除；编号写入 tombstone，后续不复用。

## 故障排查

```bash
curl -u "$OPENCODE_USERNAME:$OPENCODE_PASSWORD" http://opencode:4097/health
docker compose logs -f opencode worker api
```

如果 runner 异常退出，opencode 容器会以非零状态退出并由 Docker 重启，避免只有 OpenCode 4096 存活而 4097 不可用的假健康状态。

`Phase2EditRun.errorMessage` 记录失败阶段；`backupPath` 指向可人工恢复的备份。


## 原始需求章节覆盖分类

- 已覆盖：有有效直接测试需求标识（包含上传覆盖表中可识别的硬件接口标识）；未覆盖：已认定为需求但暂无有效追溯；非需求：初次自动生成无追溯的章节默认归入此类。
- 覆盖率 = 已覆盖 / (已覆盖 + 未覆盖)，非需求不计入分母；有统计章节但无适用需求时显示 100% 和无适用需求提示，无覆盖表时不显示百分比。
- 评审员或管理员可在覆盖分析卡片中单项或批量切换未覆盖与非需求。已覆盖章节不允许直接排除；失去最后一条有效追溯后保留需求身份。
- 分类编辑独立提交至 `POST /projects/:projectId/phase2-edits/batch`，请求包含 `expected_revision` 及 `coverage_operations: [{source_ref, classification}]`，classification 为 `requirement` 或 `non_requirement`。
- 分类决定写入 `.matrix/data/phase2-coverage-classifications.json`，与发布态 `phase2-test-traceability.json` 分离。Worker 仅执行追溯表与总 DOCX 重建，复用现有版本锁、失败草稿恢复以及快照逻辑；没有模型调用。Word 表格样式保持原样。
- 上传覆盖表中可识别的“未覆盖”及“非测试需求项”保留分类；有章节但无法识别或匹配标识时按未覆盖处理，若有有效追溯则仍为已覆盖。无法匹配原文章节的表行返回警告。
