import {useContext, useEffect, useState} from "react";
import {Alert, Button, Modal, Progress, Spin, Tooltip, message} from "antd";
import {CheckCircleOutlined, ClockCircleOutlined, EditOutlined, FileTextOutlined, InfoCircleOutlined, OrderedListOutlined, ReloadOutlined, StopOutlined, WarningOutlined, ApartmentOutlined} from "@ant-design/icons";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useParams, useSearchParams} from "react-router-dom";
import {api, type CurrentUser, type EditTimeSummary, type Phase2Run, type Project, type ReviewData, type ReviewRecord} from "./api";
import {ProjectLayout} from "./ProjectLayout";
import {ProjectIdentity} from "./projectIdentity";
import {BrowseButton, projectListParams, reviewHref} from "./navigation";
import {activityPresentation, PROJECT_STATUS} from "./projectPresentation";
import {formatElapsed} from "./runMetrics";
import {ExecutionLogDrawer} from "./ExecutionLogDrawer";
import {useProjectPageTitle} from "./projectPageTitle";

const formatDate = (value?: string) => {
    if (!value || !Number.isFinite(Date.parse(value))) return "—";
    const d = new Date(value), pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const activeRun = (run?: Phase2Run) => run?.status === "RUNNING" || run?.status === "QUEUED";

export function overviewStatistics(data?: ReviewData, reviews?: ReviewRecord[]) {
    const blocks = data?.phase2Document.chapters.flatMap(chapter => chapter.blocks) ?? [];
    const renderedIds = new Set(blocks.flatMap(block => [block.anchorId, ...(block.rowAnchorIds || [])]));
    const count = blocks.length ? data?.requirements.filter(node => node.nodeType === "requirement" && renderedIds.has(node.id)).length : undefined;
    const coverage = data?.requirementCoverageDetails;
    const hasCoverage = Boolean(coverage?.total && data?.project.status === "READY_FOR_REVIEW");
    const evaluableIds = new Set(blocks.filter(block => block.type === "heading" && block.evaluable && block.anchorId).map(block => block.anchorId));
    const latest = new Map<string, ReviewRecord>();
    for (const review of reviews ?? []) {
        if (!evaluableIds.has(review.nodeId) || !Number.isFinite(review.weightedScore)) continue;
        const previous = latest.get(review.nodeId);
        if (!previous || review.version > previous.version) latest.set(review.nodeId, review);
    }
    const score = latest.size ? [...latest.values()].reduce((sum, review) => sum + review.weightedScore, 0) / latest.size : undefined;
    return {count, coverage: hasCoverage ? data!.requirementCoverage : undefined, covered: hasCoverage ? coverage!.covered : undefined,
        applicable: hasCoverage ? coverage!.applicable : undefined, uncovered: hasCoverage ? coverage!.uncovered : undefined, score};
}

export function ProjectOverview() {
    const {id = ""} = useParams(), [params] = useSearchParams(), qc = useQueryClient(), identity = useContext(ProjectIdentity);
    const user = qc.getQueryData<CurrentUser>(["me"]) ?? identity;
    const [logOpen, setLogOpen] = useState(false), [now, setNow] = useState(Date.now());
    const project = useQuery({queryKey: ["project", id], queryFn: () => api<Project>(`/projects/${id}`), retry: false,
        refetchInterval: query => activeRun(query.state.data?.runs[0]) || ["IMPORTING", "REBUILDING", "GENERATING"].includes(query.state.data?.status || "") ? 3000 : false});
    const p = project.data, latest = p?.runs[0], running = activeRun(latest), busy = running || ["IMPORTING", "REBUILDING", "GENERATING"].includes(p?.status || "");
    const data = useQuery({queryKey: ["review-data", id], queryFn: () => api<ReviewData>(`/projects/${id}/review-data`), enabled: Boolean(p), retry: false, refetchInterval: busy ? 3000 : false});
    const reviews = useQuery({queryKey: ["reviews", id], queryFn: () => api<ReviewRecord[]>(`/projects/${id}/reviews`), enabled: p?.source === "MANUAL", retry: false});
    const editTime = useQuery({queryKey: ["edit-time", id], queryFn: () => api<EditTimeSummary>(`/projects/${id}/edit-time`), enabled: Boolean(p), retry: false});
    useProjectPageTitle(p?.name, "项目概览");
    useEffect(() => {if (!running) return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer)}, [running]);
    useEffect(() => {setNow(Date.now()); if (p?.status === "READY_FOR_REVIEW") void qc.invalidateQueries({queryKey: ["review-data", id]})}, [p?.status, id, qc]);
    const canEdit = !user?.service && p?.source === "MANUAL" && (user?.role === "ADMIN" || user?.role === "REVIEWER");
    const execution = useMutation({mutationFn: (stopId?: string) => stopId ? api<Phase2Run>(`/phase2-runs/${stopId}/cancel`, {method: "POST"}) : latest && ["FAILED", "CANCELLED"].includes(latest.status) ? api<Phase2Run>(`/phase2-runs/${latest.id}/resume`, {method: "POST"}) : api<Phase2Run>(`/phase2-runs/project/${id}`, {method: "POST", body: JSON.stringify({autoRetry: true})}),
        onSuccess: () => {for (const key of [["project", id], ["projects"], ["review-data", id], ["run-history", id]]) void qc.invalidateQueries({queryKey: key}); message.success("执行请求已提交")}, onError: e => message.error(e.message)});
    const stop = (runId: string) => Modal.confirm({title: "停止执行？", content: "终止当前生成任务，已生成的有效工件会保留。", okText: "停止执行", cancelText: "取消", okButtonProps: {danger: true}, onOk: () => execution.mutateAsync(runId)});
    const start = () => latest ? Modal.confirm({title: "重新执行？", content: ["FAILED", "CANCELLED"].includes(latest.status) ? "将从现有有效工件继续执行。" : "将启动新一轮测试需求生成。", okText: "确认", cancelText: "取消", onOk: () => execution.mutateAsync(undefined)}) : execution.mutate(undefined);
    const stat = overviewStatistics(data.data, reviews.data), hasTime = typeof latest?.elapsedMs === "number" && Boolean(latest.startedAt);
    const duration = hasTime ? formatElapsed(latest!.elapsedMs! + (latest?.status === "RUNNING" ? Math.max(0, now - project.dataUpdatedAt) : 0)) : "—";
    const activity = activityPresentation(latest ? {type: "GENERATION", status: latest.status as NonNullable<Project["currentActivity"]>["status"], progress: latest.progress, stage: latest.currentStage} : undefined);
    const statusText = running ? (latest?.status === "QUEUED" ? "排队中" : "生成中") : latest?.status === "CANCELLED" ? "已停止" : p?.status === "READY_FOR_REVIEW" ? "已完成" : PROJECT_STATUS[p?.status || ""]?.label || "—";
    const statusClass = p?.status === "READY_FOR_REVIEW" && !running ? "green" : latest?.status === "FAILED" ? "red" : "blue";
    const metrics = [
        {label: "测试需求数", value: stat.count === undefined ? "—" : `${stat.count}`, unit: stat.count === undefined ? "" : "项", icon: <FileTextOutlined/>, color: "blue"},
        {label: "需求覆盖率", value: stat.coverage === undefined ? (running || p?.status === "READY_FOR_REVIEW" ? "待统计" : "—") : `${stat.coverage.toFixed(1)}%`, hint: stat.covered === undefined ? undefined : `已覆盖 ${stat.covered} / ${stat.applicable}`, icon: <CheckCircleOutlined/>, color: "green"},
        {label: "待覆盖需求", value: stat.uncovered === undefined ? "—" : `${stat.uncovered}`, unit: stat.uncovered === undefined ? "" : "条", icon: <WarningOutlined/>, color: "orange"},
        {label: "生成需求综合评分", value: stat.score === undefined ? "—" : stat.score.toFixed(1), unit: stat.score === undefined ? "" : "/ 5 分", hint: "评分范围：1–5 分", icon: <ApartmentOutlined/>, color: "purple", info: "各已评审章节最新有效加权评分的平均值；未评审章节不参与计算。"},
        {label: "需求修改时长", value: editTime.data ? formatElapsed(editTime.data.projectDurationMs) : "—", hint: "累计有效编辑时长", icon: <ClockCircleOutlined/>, color: "cyan"}
    ];
    return <ProjectLayout projectId={id} projectName={p?.name} status={p?.status} runStatus={latest?.status} page="overview">
        {project.isPending ? <div className="project-overview-loading"><Spin/></div> : project.error ? <Alert type="error" showIcon message="项目加载失败" description={project.error.message} action={<Button onClick={() => project.refetch()}>重试</Button>}/> : p && <div className="project-overview">
            <section className="project-overview-section"><div className="project-overview-section-heading"><h2>项目基本信息</h2><div className="project-overview-actions project-overview-info-actions">
                <Button icon={<OrderedListOutlined/>} onClick={() => setLogOpen(true)}>执行日志</Button>
                <BrowseButton className="project-overview-review-button" type="primary" icon={<EditOutlined/>} to={reviewHref(id, {...projectListParams(params), entry: "dashboard"})}>查看测试需求</BrowseButton>
            </div></div><dl className="project-info-table"><dt>项目名称</dt><dd className="project-info-name">{p.name}</dd><dt>创建时间</dt><dd>{formatDate(p.createdAt)}</dd><dt>项目状态</dt><dd className={`project-overview-status ${statusClass}`}><CheckCircleOutlined/> {statusText}</dd></dl></section>
            <section className="project-overview-section"><div className="project-overview-section-heading"><h2>执行概况</h2>{canEdit && <div className="project-overview-actions">{running && latest ? <Button danger icon={<StopOutlined/>} loading={execution.isPending} onClick={() => stop(latest.id)}>停止执行</Button> : <Button icon={<ReloadOutlined/>} loading={execution.isPending} disabled={busy} onClick={start}>{latest ? "重新执行" : "开始执行"}</Button>}</div>}</div>
                <div className="project-execution-times">{[["执行开始时间", formatDate(latest?.startedAt)], ["执行结束时间", formatDate(latest?.finishedAt)], ["执行时长", duration]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
                <div className="project-execution-progress"><b>执行进度</b><Progress percent={activity.percent} status={activity.progressStatus} strokeColor={activity.strokeColor ?? (activity.progressStatus === "success" ? "#0a9727" : undefined)}/></div>
                {latest?.errorMessage && latest.status === "FAILED" && <Alert showIcon type="error" message="执行失败" description={latest.errorMessage}/>}
            </section>
            <section className="project-overview-section"><h2>统计数据</h2><div className="project-overview-metrics">{metrics.map(metric => <div key={metric.label} className={`project-overview-metric ${metric.color}`}><div className="project-metric-icon">{metric.icon}</div><div><div className="project-metric-label">{metric.label}{metric.info && <Tooltip title={metric.info}><InfoCircleOutlined/></Tooltip>}</div><strong>{metric.value}{metric.unit && <small> {metric.unit}</small>}</strong>{metric.hint && <p>{metric.hint}</p>}</div></div>)}</div>
                {(data.error || reviews.error || editTime.error) && <Alert type="warning" showIcon message="部分统计数据暂时无法加载"/>}
            </section>
            {logOpen && <ExecutionLogDrawer projectId={id} projectName={p.name} onClose={() => setLogOpen(false)} onStop={stop} canStop={Boolean(canEdit)} stopping={execution.isPending}/>}
        </div>}
    </ProjectLayout>
}
