import {useContext, type ReactNode} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {ProjectIdentity} from "./projectIdentity";
import type {CurrentUser} from "./api";
import {ArrowLeftOutlined, FileTextOutlined, HistoryOutlined, LayoutOutlined, FolderOpenOutlined} from "@ant-design/icons";
import {Layout, Tag, Tooltip} from "antd";
import {useSearchParams} from "react-router-dom";
import {AppHeader} from "./AppHeader";
import {BrowseLink, projectArtifactsHref, projectDetailHref, projectListParams, reviewHref, revisionHistoryHref, workbenchBackNavigation} from "./navigation";
import {PROJECT_STATUS} from "./projectPresentation";
import "./Management.css";
import "./ProjectLayout.css";

export function ProjectLayout({projectId, projectName, status, runStatus, page, historyDisabled, beforeLeave, actions, children}: {
    projectId: string; projectName?: string; status?: string; runStatus?: string; page: "overview" | "review" | "history" | "artifacts";
    historyDisabled?: boolean;
    beforeLeave?: () => boolean; actions?: ReactNode; children: ReactNode;
}) {
    const [params] = useSearchParams(), qc = useQueryClient(), identity = useContext(ProjectIdentity);
    const user = qc.getQueryData<CurrentUser>(["me"]) ?? identity;
    const canViewArtifacts = user?.role === "ADMIN" && !user.service;
    const title = page === "overview" ? "项目概览" : page === "history" ? "修订历史" : page === "artifacts" ? "生成工件" : "测试需求";
    const historyUnavailable = page !== "history" && (historyDisabled || ["IMPORTING", "GENERATING", "REBUILDING"].includes(status || "") || ["QUEUED", "RUNNING"].includes(runStatus || ""));
    const runPresentation: Record<string, {label: string; color: string}> = {
        QUEUED: {label: "排队中", color: "gold"}, RUNNING: {label: "执行中", color: "blue"},
        FAILED: {label: "执行失败", color: "red"}, CANCELLED: {label: "已停止", color: "default"}
    };
    const presentation = !["IMPORTING", "REBUILDING"].includes(status || "") && runStatus && runPresentation[runStatus]
        ? runPresentation[runStatus] : status === "READY_FOR_REVIEW" ? {label: "已完成", color: "green"} : status ? PROJECT_STATUS[status] : undefined;
    const back = workbenchBackNavigation(projectId, params);
    return <div className={`project-layout project-layout-${page}`}>
        <AppHeader beforeLeave={beforeLeave}/>
        <div className="project-layout-grid">
            <div className="project-layout-back"><BrowseLink to={back.backTo} beforeLeave={beforeLeave}><ArrowLeftOutlined/> {back.backLabel}</BrowseLink></div>
            <div className="project-layout-page-title"><h1>{title}</h1>{actions}</div>
            <aside className="project-layout-sidebar" aria-label="项目导航">
                <div className="project-layout-identity">
                    <Tooltip title={projectName}><strong>{projectName || "项目"}</strong></Tooltip>
                    {presentation && <div><Tag color={presentation.color}>{presentation.label}</Tag></div>}
                </div>
                <nav>
                    <BrowseLink to={projectDetailHref(projectId, params)} beforeLeave={beforeLeave} className={`management-nav ${page === "overview" ? "selected" : ""}`}><LayoutOutlined/> 项目概览</BrowseLink>
                    <BrowseLink to={reviewHref(projectId, {...projectListParams(params), entry: "dashboard"})} beforeLeave={beforeLeave} className={`management-nav ${page === "review" ? "selected" : ""}`}><FileTextOutlined/> 测试需求</BrowseLink>
                    <BrowseLink to={revisionHistoryHref(projectId, params)} beforeLeave={beforeLeave} disabled={historyUnavailable} title={historyUnavailable ? "生成或发布完成后可查看修订历史" : undefined} className={`management-nav ${page === "history" ? "selected" : ""}`}><HistoryOutlined/> 修订历史</BrowseLink>
                    {canViewArtifacts && <BrowseLink to={projectArtifactsHref(projectId, params)} beforeLeave={beforeLeave} className={`management-nav ${page === "artifacts" ? "selected" : ""}`}><FolderOpenOutlined/> 生成工件</BrowseLink>}
                </nav>
            </aside>
            <main className="project-layout-main">{children}</main>
        </div>
    </div>
}

export function ProjectWorkbenchFrame({projectId, projectName, status, runStatus, embedded, historyDisabled, beforeLeave, children}: {
    projectId: string; projectName?: string; status?: string; runStatus?: string; embedded: boolean; historyDisabled?: boolean; beforeLeave?: () => boolean; children: ReactNode;
}) {
    const content = <Layout className="shell review-shell">{children}</Layout>;
    return embedded ? content : <ProjectLayout projectId={projectId} projectName={projectName} status={status} runStatus={runStatus} page="review" historyDisabled={historyDisabled} beforeLeave={beforeLeave}>{content}</ProjectLayout>;
}

export function ProjectRevisionFrame({projectId, projectName, status, runStatus, embedded, children}: {
    projectId: string; projectName?: string; status?: string; runStatus?: string; embedded: boolean; children: ReactNode;
}) {
    return embedded ? <>{children}</> : <ProjectLayout projectId={projectId} projectName={projectName} status={status} runStatus={runStatus} page="history">{children}</ProjectLayout>;
}
