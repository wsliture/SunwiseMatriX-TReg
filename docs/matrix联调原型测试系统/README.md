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
