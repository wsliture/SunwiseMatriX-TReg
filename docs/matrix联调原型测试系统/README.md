# Matrix iframe 联调测试台

需要 Node.js 22+。在本目录安装依赖并启动服务。

```powershell
npm install
Copy-Item .env.example .env
npm start
```

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Docker 内的 API 需要转发请求时，改为电脑网卡的 IPv4 地址 |
| `PORT` | `3002` | 联调测试台端口 |
| `REVIEW_URL` | `http://localhost:8080/projects/review` | requirements-manager 固定 iframe 入口 |
| `DATABASE_URL` | 空 | PostgreSQL 连接串。建议使用仅有查询权限的账号，能读取 `MatrixPlanningRun`、`Phase2Run` 和 `Project` |

重启测试台使配置生效。把 requirements-manager 的 Matrix 回调基地址设为测试台的地址（例如 `http://10.161.137.43:3002`），再用同一个地址打开测试台。验证结束后，将回调基地址恢复为之前使用的 Matrix 地址。

默认展示未运行空态，可点击「执行测试需求智能生成」验证模拟会话。右侧显示初始化消息和成功回传，重发的相同初始化消息合并显示。启动接口使用固定的模拟 token，只返回本地模拟会话 ID。测试台不会入队或调用模型。

配置数据库后，「已有运行」下展示可解析的 Matrix 成功运行，「工作区已有成果」另外列出关联运行已取消、工作区已处于待评审且已有成功记录和需求节点的项目。数据由数据库实时只读查询。选择记录后，iframe 通过 requirements-manager 的现有接口加载对应项目。未配置数据库时仍可测试空态和模拟会话。

## 需求与用例双向跳转

已有 .env 时保留现有配置，运行 npm start。使用与 Matrix 回调基地址相同的来源打开测试台。联调需要使用包含双向跳转功能的 Web 版本。

1. 按[动态测试追踪关系接口测试](../动态测试追踪关系接口测试.md)启动模拟服务。API 运行在 Docker Desktop 时，在 requirements-manager 根目录执行 `python scripts/mock_dynamic_test_traceability.py --host 0.0.0.0 --port 18081`，在 Matrix 设置中将动态测试服务基地址设为 `http://host.docker.internal:18081`。本机直接运行 API 时使用 `http://127.0.0.1:18081`。
2. 选择包含 TR-JK 需求的运行，例如本地 Matrix 联调项目 planning-001。填写 TR-JK-001 后重新加载 iframe，检查右侧自动定位、高亮和用例列表。也可按回车或点击「定位需求」在当前 iframe 内依次测试 TR-JK-015、无用例的 TR-JK-016 和不存在的 TR-NOT-FOUND。
3. 查看通信记录。每次有效定位均应收到一次 `matrix:planning:item-opened`，itemId 等于目标编号。不存在时工作台提示“未在本轮测试策划中找到该需求”。收到匹配回执后测试台会补发不含目标的 bootstrap，清除定位状态，保留输入框方便复测。留空重新加载时不应收到回执。
4. 点击正文 TC 标签或拓扑图第四列卡片，检查 `matrix:planning:open-case` 携带外部 projectId、planningRunId 和 caseId。测试台只展示模拟跳转信息，不打开真实动态测试页面。通信记录中的 token 已脱敏。
