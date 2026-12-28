import {Alert, Button, Spin} from "antd";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Navigate, useParams, useSearchParams} from "react-router-dom";
import {api, type CurrentUser, type Project} from "./api";
import {DebugFilesPanel} from "./DebugFilesPanel";
import {ProjectLayout} from "./ProjectLayout";
import {projectDetailHref} from "./navigation";
import {useProjectPageTitle} from "./projectPageTitle";

export function ProjectArtifacts() {
    const {id = ""} = useParams(), [params] = useSearchParams(), qc = useQueryClient();
    const user = qc.getQueryData<CurrentUser>(["me"]);
    const allowed = user?.role === "ADMIN" && !user.service;
    const project = useQuery({queryKey: ["project", id], queryFn: () => api<Project>(`/projects/${id}`), enabled: allowed, retry: false,
        refetchInterval: query => {
            const p = query.state.data;
            return ["IMPORTING", "GENERATING", "REBUILDING"].includes(p?.status || "") ||
                ["QUEUED", "RUNNING"].includes(p?.runs[0]?.status || "") ? 3000 : false;
        }});
    const p = project.data, latest = p?.runs[0];
    useProjectPageTitle(p?.name, "生成工件");
    if (!allowed) return <Navigate replace to={projectDetailHref(id, params)}/>;
    if (!p) return <ProjectLayout projectId={id} page="artifacts">
        <div className="project-overview">{project.error ? <Alert type="error" showIcon message="项目加载失败"
            description={project.error.message} action={<Button onClick={() => project.refetch()}>重试</Button>}/> : <Spin/>}</div>
    </ProjectLayout>;
    const running = ["IMPORTING", "GENERATING", "REBUILDING"].includes(p.status) || ["QUEUED", "RUNNING"].includes(latest?.status || "");
    return <DebugFilesPanel key={id} projectId={id} projectName={p.name} status={p.status} runStatus={latest?.status} running={running}/>;
}
