# 动态测试 iframe 集成与双向跳转接口文档（未实施部分）

- 日期：2026-12-15
- 适用：Matrix（宿主）、测试策划工具（`toolId=planning`）、动态测试工具（`toolId=tcgen`）。供测试策划开发与动态测试集成开发共同评审、联调使用。
- 范围：**只覆盖尚未实施的工作**。
  - 已完成、不在本文重复：测试策划的 iframe 嵌入（`bootstrap`、发起会话、`open-session`），动态测试集成沿用同一模式。
  - 本文新增：①动态测试 iframe 集成；②三方双向跳转（planning ↔ tcgen）。
  - 本文只写**双方共同遵守的接口契约**；Matrix 内部实现（结果页 tab 切换方式、路由参数、宿主组件）不在本文展开，工具方只需按契约收发消息与调用接口。

## 1. 分工总览

| 工作项 | Matrix | planning | tcgen |
|---|---|---|---|
| 动态测试 iframe 集成（初始化、发起会话、成功回传） | 新增宿主与发起校验 | — | **新增页面实现** |
| 跳转：planning → tcgen 用例 | 切到动态测试结果页并转发定位参数 | **发 `open-case` 消息** | **按来源 run 检索并展开用例** |
| 跳转：tcgen → planning 需求 | 切到测试策划结果页并转发定位参数 | **展开对应需求** | **发 `open-requirement` 消息** |
| 展开完成确认 | 收到 `item-opened` 后清理定位参数 | **发 `item-opened`** | **发 `item-opened`** |

**设计原则**：Matrix 不建链、不存链，只做导航中继——"需求 ↔ 用例"的关系由两个工具各自掌握（tcgen 发起时已收到 `planningRunId`），跨工具跳转所需的检索由目标工具完成。

## 2. 动态测试 iframe 集成（新）

### 2.1 消息通道通用约定

与测试策划一致，简述：

- iframe 由 Matrix 执行结果页嵌入；工具页面须允许被 Matrix 嵌入（CSP `frame-ancestors`，不得设置阻止嵌入的 `X-Frame-Options`）。
- 工具页面**只接受**来自约定 Matrix 父页面源站的 `postMessage`；Matrix 父页面**只接受**来自当前 iframe 窗口且源站与固定入口一致的 `postMessage`。
- token 只经 `postMessage` 传递，不得写入 URL、浏览器历史或日志。
- iframe 使用自身配置的 Matrix API 基址发起 HTTP 调用，不从初始化消息中接收该基址。
- 工具停用时，结果页仍可展示 iframe；但发起会话必须被拒绝（Matrix 接口返回错误）。

### 2.2 初始化：Matrix → tcgen iframe

消息类型：`matrix:tcgen:bootstrap`

```json
{
  "type": "matrix:tcgen:bootstrap",
  "projectId": "131",
  "runId": "最近一次动态测试runId或null",
  "token": "Matrix登录token"
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `type` | string | 固定 `matrix:tcgen:bootstrap` |
| `projectId` | string | 当前 Matrix 项目 ID |
| `runId` | string \| null | 要展示的轮次：会话详情取该会话 tcgen 能力的 `currentRunId`，没有时取 `batchRunId`；项目级结果页取项目最新 tcgen 能力的对应字段；都没有为 `null` |
| `token` | string | Matrix 登录 token，用于 §2.3 |

`runId` 为 `null` 时页面仍应正常打开并显示发起按钮。

### 2.3 发起会话：tcgen → Matrix

```http
POST {Matrix API 基址}/matrix/tools/sessions/start
X-Access-Token: <token>
Content-Type: application/json
```

```json
{"projectId": "131", "toolId": "tcgen"}
```

成功响应（Matrix 标准包装），从 `result` 读取两个字符串 ID：

```json
{
  "success": true,
  "message": "",
  "code": 200,
  "result": {"projectId": "131", "sessionId": "900108"}
}
```

失败返回标准错误（`success=false`、`code`、`message`），iframe 展示 `message`、不发送 §2.4 消息。可能原因：

- 工具未登记或已停用；
- 无项目写权限；
- **动态测试特有**：项目最新测试策划 run 非成功（非 `COMPLETED`），或其测试需求文档不可取。

> 动态测试的输入依赖测试策划结果，该校验由 Matrix 在发起时统一完成，tcgen 页面**无需重复校验**。

接口返回仅表示会话及运行已创建，不代表执行完成；执行结果按工具自身的进度/结果回调上报。

### 2.4 启动成功回传：tcgen → Matrix

仅当 §2.3 成功且 `projectId`、`sessionId` 均存在时发送：

```json
{
  "type": "matrix:tcgen:open-session",
  "projectId": "131",
  "sessionId": "900108"
}
```

- `targetOrigin` 使用已校验的初始化消息的 `event.origin`。
- Matrix 校验来源与 `projectId` 后跳转到该会话详情页；`sessionId` 为空或 `projectId` 不一致则忽略。

## 3. 双向跳转（三方新）

### 3.1 跳转一：planning → tcgen 用例详情

**planning 页面**在用户点击某用例时向父窗口发送：

```json
{
  "type": "matrix:planning:open-case",
  "projectId": "131",
  "planningRunId": "r-20261210-0001",
  "caseId": "TC-GN-002"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `type` | 是 | 固定 `matrix:planning:open-case` |
| `projectId` | 是 | 必须与当前项目一致 |
| `planningRunId` | 是 | 当前 planning 轮次 |
| `caseId` | 是 | 目标用例号（tcgen 的 `tcId`），非空，≤200 字符 |

**不传 tcgen 轮次**：由 tcgen 自行检索。

**Matrix 行为**：校验消息后切换到动态测试结果页并重新初始化 tcgen iframe，bootstrap 在 §2.2 基础上追加：

| 字段 | 说明 |
|---|---|
| `openCaseId` | 待展开的用例号（= `caseId`） |
| `sourcePlanningRunId` | 来源 planning runId（= `planningRunId`） |

`bootstrap.runId` 仍按 §2.2 既有口径（兜底展示轮次）。

**tcgen 行为**：

1. 收到 `openCaseId` 非空时，**按 `sourcePlanningRunId` 检索本工具的最新批次**，在该批次中查找 `tcId` 与 `openCaseId` 相同的用例并展开详情。
2. 找到 → 展开并回发 §3.5 的 `item-opened`。
3. 未找到 → 页面内提示「未在最新的动态测试批次中找到该用例」，**不跨批次搜索**；同样回发 `item-opened`（避免父窗口保留定位参数）。

### 3.2 跳转二：tcgen → planning 需求展开

**tcgen 页面**在用户点击用例的「来源需求」时发送：

```json
{
  "type": "matrix:tcgen:open-requirement",
  "projectId": "131",
  "runId": "r-20261212-0003",
  "planningRunId": "r-20261210-0001",
  "requirementId": "TR-GN-001"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `type` | 是 | 固定 `matrix:tcgen:open-requirement` |
| `projectId` | 是 | 必须与当前项目一致 |
| `runId` | 是 | 当前 tcgen 轮次（审计用） |
| `planningRunId` | 是 | 本轮发起 tcgen 时收到的值；tcgen 为全新接入，所有轮次均必有此值 |
| `requirementId` | 是 | 目标需求号（planning 的业务编号），非空，≤200 字符 |

**Matrix 行为**：校验后切换到测试策划结果页并重新初始化 planning iframe，bootstrap 追加：

| 字段 | 说明 |
|---|---|
| `openRequirementId` | 待展开的需求号（= `requirementId`） |
| `sourceTcgenRunId` | 来源 tcgen runId（= `runId`） |

同时 `bootstrap.runId` 取 **`planningRunId`**（覆盖既有会话/项目口径）。

**planning 行为**：

1. 收到 `openRequirementId` 非空时，以 `bootstrap.runId` 定位轮次并展开该需求（含关联用例列表），**不改写轮次**。
2. 找到 → 展开并回发 §3.5 的 `item-opened`。
3. 未找到 → 页面内提示「未在本轮测试策划中找到该需求」，不跨轮跳转；同样回发 `item-opened`。

### 3.3 bootstrap 扩展字段汇总

| 消息 | 新增字段 |
|---|---|
| `matrix:planning:bootstrap` | `openRequirementId`（string\|null）、`sourceTcgenRunId`（string\|null） |
| `matrix:tcgen:bootstrap` | `openCaseId`（string\|null）、`sourcePlanningRunId`（string\|null） |

字段缺失或为 `null` 时按原逻辑加载首页，不影响既有行为。

### 3.4 跳转消息通用要求

- 用户点击时**只发送一次**；防重复点击导致多次切换。
- `targetOrigin` 使用校验过的 `event.origin`，不得为 `*`。
- 字段非空校验 + 长度上限（≤200），Matrix 与目标工具均应校验。
- Matrix 只做导航中继，不解释、不存储 `caseId`/`requirementId`。

### 3.5 展开完成确认：{tool} → Matrix

工具页面处理完展开（**成功展开或给出未找到提示**）后发送：

```json
{
  "type": "matrix:tcgen:item-opened",
  "projectId": "131",
  "itemId": "TC-GN-002"
}
```

| 字段 | 说明 |
|---|---|
| `type` | `matrix:planning:item-opened` 或 `matrix:tcgen:item-opened` |
| `projectId` | 必须与当前项目一致 |
| `itemId` | 已完成处理的条目号（用例号或需求号） |

Matrix 收到后清理 URL 中的定位参数（避免刷新/切换 tab 时重复自动展开）；`itemId` 与当前待处理条目不匹配时忽略。

## 4. 边界与异常

| 场景 | 约定 |
|---|---|
| 目标工具已停用 | 结果页仍可展示 iframe 并跳转；发起会话被拒绝（§2.3） |
| 目标条目未找到 | 目标工具仅提示，不跨轮/跨批次搜索，仍回发 `item-opened` |
| 消息来源不合法（其他 iframe/源站）或 `projectId` 不符 | 接收方忽略，不跳转、不报错泄露 |
| `caseId`/`requirementId` 为空或超长 | 接收方忽略 |
| 同一跳转重复点击 | 只发送一次；Matrix 对同一定位参数不重复切换 |
| 从会话详情发起跳转 | 会话上下文保留；目标轮次按 §3.1/§3.2 规则确定 |
| 刷新跳转后的页面 | 定位参数已清理，停留在同一工具轮次；条目需重新点击展开 |

## 5. 三方联调场景

| 场景 | 预期 |
|---|---|
| tcgen 首次打开（无 `runId`） | 页面正常展示，显示发起按钮 |
| tcgen 从会话详情进入 | 展示该会话轮次结果 |
| tcgen 点击发起 | `sessions/start` 返回 200 含两个 ID，父页面跳转会话详情 |
| tcgen 发起但最新测试策划非成功 | 接口返回标准错误，页面展示 `message`，不创建会话 |
| planning 中点击某用例 | 切到动态测试结果页；tcgen 按 `sourcePlanningRunId` 检索最新批次，找到并展开同 `tcId` 用例，回发 `item-opened` |
| 该用例不在最新批次 | tcgen 提示未找到，不切批次，回发 `item-opened` |
| tcgen 中点击"来源需求" | 切到测试策划结果页；planning 以 `planningRunId` 定位并展开该需求，回发 `item-opened` |
| 需求在当前轮次不存在 | planning 提示未找到，不跨轮，回发 `item-opened` |
| 伪造跳转消息 | 被忽略，无跳转 |
| 工具停用 | 结果页可查看，发起被拒绝 |

## 6. 不在本文范围

- 测试策划 iframe 嵌入的既有协议（`matrix:planning:bootstrap` / `matrix:planning:open-session`）——已上线，行为不变；仅新增 §3 的跳转相关消息与 bootstrap 字段。
- Matrix 内部实现：结果页 tab 切换方式、路由参数命名、宿主组件、End 侧能力入口查询等，均不展开。
- 动态测试的发起输入（测试需求文档、`planningRunId` 随接口下发）由 Matrix 与 tcgen 服务端协议约定，见《Matrix外部HTTP工具对接-测试用例生成-编排方案》。
