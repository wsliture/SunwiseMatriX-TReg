import {type RunEvent} from "./api";
import {stageName} from "./projectPresentation";
import {runWarningDetails} from "./runLogDetails";
export function eventText(item: RunEvent) {
    const mode = String(item.payload.mode || ""), stage = stageName(mode, item.payload.batchIndex);
    if (item.type === "run.queued") return "任务已进入执行队列";
    if (item.type === "run.started") return `Worker已开始第${Number(item.payload.attempt || 1)}次执行`;
    if (item.type === "run.resumed") return item.payload.reason ? `已继续生成测试需求：${String(item.payload.reason)}` : "已继续生成测试需求";
    if (item.type === "run.attempt_failed") return `第${Number(item.payload.attempt || 1)}次执行失败：${item.payload.stage ? `${stageName(String(item.payload.stage))}；原因：${String(item.payload.reason || item.payload.message || "未知错误")}` : String(item.payload.message || "未知错误")}`;
    if (item.type === "run.retry_queued") return `已自动安排第${Number(item.payload.attempt || 1)}次执行`;
    if (item.type === "run.auto_retry_changed") return item.payload.enabled ? "已开启失败自动重试" : "已关闭失败自动重试";
    if (item.type === "model.selected") return `使用模型：${String(item.payload.name || item.payload.model || "OpenCode当前配置模型")}`;
    if (item.type === "session.created") return "OpenCode会话创建成功";
    if (item.type === "command.started") return "已提交测试需求生成命令";
    if (item.type === "stage.running") return `开始：${stage}`;
    if (item.type === "stage.completed") {
        const {warnings, skippedCount: skipped} = runWarningDetails(item.payload);
        const warningCount = warnings.length;
        const detail = [warningCount ? `${warningCount}条容错警告` : "", skipped ? `跳过${skipped}项` : ""].filter(Boolean).join("，");
        return `完成：${stage}${detail ? `（${detail}）` : ""}`
    }
    if (item.type === "run.succeeded") return "测试需求生成完成";
    if (item.type === "run.cancelled") return "用户已终止测试需求生成";
    if (item.type === "run.failed") return `生成失败：${String(item.payload.message || "未知错误")}`;
    return item.type
}
