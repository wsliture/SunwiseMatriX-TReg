import {knownStageName} from "../../worker/src/stage-presentation";
import type {CurrentActivity, Project, ReviewSummary} from "./api";

export const PROJECT_STATUS: Record<string, {label: string; color: string}> = {
    IMPORTING: {label: "正在导入", color: "blue"},
    PENDING_GENERATION: {label: "待生成", color: "gold"},
    INCOMPLETE_MATRIX: {label: "生成未完成", color: "orange"},
    GENERATING: {label: "生成中", color: "blue"},
    REBUILDING: {label: "更新发布中", color: "blue"},
    READY_FOR_REVIEW: {label: "成果已就绪", color: "green"},
    FAILED: {label: "处理失败", color: "red"}
};

export function stageName(value: string, batchIndex?: unknown) {
    return knownStageName(value, batchIndex) ?? value.split(":", 1)[0]
}

export type ActivityPresentation = {
    text: string;
    percent: number;
    progressStatus: "normal" | "active" | "success" | "exception";
    strokeColor?: string
};

export function activityPresentation(value?: CurrentActivity | null): ActivityPresentation {
    if (!value) return {text: "生成任务：尚未开始", percent: 0, progressStatus: "normal", strokeColor: "#bfbfbf"};
    const generation = value.type === "GENERATION", task = generation ? "生成任务" : "更新发布",
        action = generation ? "生成" : "更新", stage = value.stage ? stageName(value.stage) : "任务启动中";
    if (value.status === "QUEUED") return {text: `${task}：排队中`, percent: value.progress, progressStatus: "normal"};
    if (value.status === "RUNNING") return {text: `正在${action}：${stage}`, percent: value.progress, progressStatus: "active"};
    if (value.status === "SUCCEEDED") return {text: `${task}：已完成`, percent: 100, progressStatus: "success"};
    if (value.status === "CANCELLED") return {text: `上次${action}：已终止，可重新开始`, percent: value.progress,
        progressStatus: "normal", strokeColor: "#bfbfbf"};
    return {text: `${action}失败：${stage}`, percent: value.progress, progressStatus: "exception"}
}

export function projectsNeedPolling(projects?: Pick<Project, "currentActivity">[]) {
    return Boolean(projects?.some(project =>
        project.currentActivity?.status === "QUEUED" || project.currentActivity?.status === "RUNNING"))
}

export function phase2RunButtonLabel(status?: string) {
    if (status === "QUEUED" || status === "RUNNING") return "正在生成测试需求";
    if (status === "SUCCEEDED") return "重新生成测试需求";
    if (status === "FAILED" || status === "CANCELLED") return "继续生成测试需求";
    return "开始生成测试需求"
}

export function reviewSummaryText(summary?: ReviewSummary | null) {
    if (summary?.status === "COMPLETED") return `评审已完成 · ${summary.reviewed}/${summary.total}`;
    if (summary?.status === "IN_PROGRESS") return `评审中 · ${summary.reviewed}/${summary.total}`;
    return "评审尚未开始"
}
