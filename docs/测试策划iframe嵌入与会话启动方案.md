# 测试策划 iframe 嵌入与会话启动

## 流程

1. End 在现有 `GET /matrix/capabilities` 响应中，为测试策划能力提供固定入口 `iframeUrl`（由工具登记的 `baseUrl + jumpPath` 组成）。
2. 从会话详情进入执行结果时，Matrix 保留当前 `sessionId`，并从该会话的测试策划能力读取 `runId`；不得回退到项目全局最新记录。项目级最近结果页才使用项目最新状态。iframe 加载后，Matrix 定向发送当前项目 ID、对应 `runId` 和 token。没有该会话的 `runId` 时仍加载页面，并传 `null`。
3. 用户在 iframe 中点击发起后，测试策划页面调用 Matrix 的会话启动接口。
4. 启动成功后，iframe 将返回的项目 ID、会话 ID 发给父窗口。Matrix 校验消息后跳转到对应会话详情页。

## Matrix 传给 iframe

消息类型：`matrix:planning:bootstrap`

```json
{
  "type": "matrix:planning:bootstrap",
  "projectId": "131",
  "runId": "最近一次测试策划runId或null",
  "token": "Matrix登录token"
}
```

会话详情场景下，`runId` 优先取当前会话测试策划能力的 `currentRunId`，没有时取该能力的 `batchRunId`；两者都没有时为 `null`。项目级最近结果页则取项目最新测试策划能力的对应字段。

## iframe 启动会话

iframe 使用自身配置的 Matrix API 基址，不从初始化消息中接收该参数。

```http
POST {Matrix API 基址}/matrix/tools/sessions/start
X-Access-Token: <token>
Content-Type: application/json
```

```json
{"projectId": "131", "toolId": "planning"}
```

响应使用 Matrix 标准包装。成功时从 `result` 读取 `projectId` 和 `sessionId`：

```json
{
  "success": true,
  "message": "",
  "code": 200,
  "result": {
    "projectId": "131",
    "sessionId": "900108"
  }
}
```

只有启动成功且两个 ID 都存在时，iframe 才向父窗口发送：

```json
{
  "type": "matrix:planning:open-session",
  "projectId": "131",
  "sessionId": "900108"
}
```

`postMessage` 的 `targetOrigin` 使用收到并验证过的 Matrix 初始化消息的 `event.origin`。

## 对接要求

- 固定入口地址需配置在工具登记的 `baseUrl + jumpPath` 中；没有 `runId` 时页面仍应可打开并显示发起按钮。
- iframe 页面需允许 Matrix 页面嵌入，并在自身校验 Matrix 父页面源站。
- token 只通过 `postMessage` 传递，不放入 URL、浏览器历史或日志。
- Matrix 只接受来自当前 iframe 窗口及固定入口源站的回传，并要求回传的 `projectId` 与当前项目一致。

