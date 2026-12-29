import {useEffect, useState} from "react";
import {Alert, Button, Card, Dropdown, Empty, Input, Modal, Pagination, Progress, Segmented, Select, Spin, Table, Tag, message, type MenuProps} from "antd";
import {AppstoreOutlined, CheckCircleOutlined, ClockCircleOutlined, DeleteOutlined, EditOutlined, EllipsisOutlined, FolderOutlined, OrderedListOutlined, PlayCircleOutlined, PlusOutlined, SearchOutlined, StopOutlined, WarningOutlined} from "@ant-design/icons";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useSearchParams} from "react-router-dom";
import {api, type CurrentActivity, type Phase2Run, type CurrentUser, type Project} from "./api";
import {ManagementLayout} from "./ManagementLayout";
import {ProjectEditorModal} from "./ProjectEditorModal";
import {ExecutionLogDrawer} from "./ExecutionLogDrawer";
import {BrowseLink, DASHBOARD_DEFAULT_PAGE_SIZE, DASHBOARD_PAGE_SIZES, dashboardPageSize, dashboardWorkbenchHref, pageHref} from "./navigation";
import {activityPresentation} from "./projectPresentation";
import {formatElapsed} from "./runMetrics";

export type DashboardProject = {id: string; name: string; source: "MANUAL" | "MATRIX"; sourceVersion: number;
    status: string; dashboardStatus: string; createdAt: string; updatedAt: string; currentActivity: CurrentActivity | null;
    latestRun: Phase2Run | null; hasHistory: boolean; requirementCount: number | null; coverage: number | null};
type DashboardResponse = {items: DashboardProject[]; total: number; page: number; pageSize: number;
    statistics: {total: number; running: number; completed: number; stopped: number; failed: number}};
const labels: Record<string, {text: string; color: string}> = {
    QUEUED:{text:"排队中",color:"gold"}, RUNNING:{text:"生成中",color:"blue"}, REBUILDING:{text:"发布中",color:"blue"},
    SUCCEEDED:{text:"已完成",color:"green"}, CANCELLED:{text:"已停止",color:"default"}, FAILED:{text:"执行失败",color:"red"},
    PENDING:{text:"待执行",color:"default"}, IMPORTING:{text:"正在导入",color:"cyan"}
};
const date = (v?: string) => v ? new Date(v).toLocaleString("zh-CN", {hour12:false}).replaceAll("/", "-") : "—";
const isActive = (p: DashboardProject) => p.dashboardStatus === "RUNNING" || p.dashboardStatus === "QUEUED";
const projectBusy = (p: DashboardProject) => isActive(p) || ["IMPORTING","REBUILDING"].includes(p.dashboardStatus);
export function dashboardProjectMenuItems(p: DashboardProject, role?: CurrentUser["role"]): NonNullable<MenuProps["items"]> {
    return [
        ...((role === "ADMIN" || role === "REVIEWER") && p.source === "MANUAL" ? [{key:"edit", label:"编辑", icon:<EditOutlined/>, disabled:projectBusy(p)}] : []),
        ...(role === "ADMIN" ? [{key:"delete", label:"删除", icon:<DeleteOutlined/>, danger:true, disabled:projectBusy(p)}] : [])
    ];
}
const statusBadge = (p: DashboardProject) => <Tag className="project-status-pill" color={labels[p.dashboardStatus]?.color ?? "default"}>● {labels[p.dashboardStatus]?.text ?? "未知状态"}</Tag>;
export function projectCoverageText(p: DashboardProject) {
    return p.coverage !== null ? `${p.coverage.toFixed(1)}%` : ["RUNNING","REBUILDING","SUCCEEDED"].includes(p.dashboardStatus) ? "待统计" : "—";
}
function ProjectProgress({project:p, elapsed}: {project:DashboardProject; elapsed: string}) {
    const activity = activityPresentation(p.currentActivity);
    return <div className="project-progress">
        <Progress percent={p.currentActivity ? activity.percent : p.dashboardStatus === "SUCCEEDED" ? 100 : 0}
            status={activity.progressStatus} strokeColor={activity.strokeColor} size="small" format={percent=>`${percent ?? 0}%`}/>
        <p>{p.dashboardStatus === "IMPORTING" ? "正在建立文档索引" : activity.text}</p>
        <div className="project-timing"><span><ClockCircleOutlined/> 执行开始时间：{date(p.currentActivity?.startedAt)}</span><span>执行时长：{elapsed}</span></div>
    </div>;
}
function ProjectMetrics({project:p}: {project:DashboardProject}) {
    return <div className="project-metrics"><div><span>测试需求数</span><strong>{p.requirementCount ?? "—"}</strong></div>
        <div><span>需求覆盖率</span><strong>{projectCoverageText(p)}</strong>{projectCoverageText(p)==="待统计" && <small>完成后统计</small>}</div></div>;
}
export function ProjectsPage() {
    const qc=useQueryClient(), user=qc.getQueryData<CurrentUser>(["me"]), canEdit=user?.role==="ADMIN" || user?.role==="REVIEWER";
    const [params,setParams]=useSearchParams(), q=params.get("q") || "", status=params.get("status") || "", view=params.get("view")==="list" ? "list" : "card";
    const rawPage=Number(params.get("page")), page=Number.isSafeInteger(rawPage) && rawPage>0 ? rawPage : 1, [search,setSearch]=useState(q);
    const pageSize=dashboardPageSize(params.get("pageSize"));
    const update = (values: Record<string,string|undefined>, replace=false) => setParams(previous => {
        const next=new URLSearchParams(previous); for(const [key,val] of Object.entries(values)) {if(val) next.set(key,val);else next.delete(key);} return next;
    }, {replace});
    useEffect(()=>{setSearch(q);},[q]);
    useEffect(()=>{if(search.trim()===q) return; const timer=setTimeout(()=>update({q:search.trim(),page:undefined},true),300);return()=>clearTimeout(timer);},[search,q]);
    const query=useQuery({queryKey:["projects","dashboard",q,status,page,pageSize], queryFn:({signal})=>api<DashboardResponse>(pageHref("/projects/dashboard",{q,status,page:String(page),pageSize:String(pageSize)}),{signal}),
        refetchInterval: query=>query.state.data?.statistics.running || query.state.data?.items.some(p=>p.dashboardStatus==="IMPORTING") ? 3000 : 10000, refetchOnWindowFocus:"always"});
    useEffect(()=>{if(query.data && query.data.page!==page) update({page:query.data.page>1?String(query.data.page):undefined},true);},[query.data?.page,page]);
    const [editor,setEditor]=useState<DashboardProject|"new"|null>(null), [log,setLog]=useState<DashboardProject|null>(null), [now,setNow]=useState(Date.now());
    useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000); return()=>clearInterval(timer);},[]);
    const refresh=(id?: string)=>{void qc.invalidateQueries({queryKey:["projects"]}); if(id){void qc.invalidateQueries({queryKey:["project",id]});void qc.invalidateQueries({queryKey:["run-history",id]});}};
    const execution=useMutation({mutationFn:({p,stopId}:{p:DashboardProject;stopId?:string})=> stopId
        ? api<Phase2Run>(`/phase2-runs/${stopId}/cancel`,{method:"POST"})
        : p.latestRun && ["FAILED","CANCELLED"].includes(p.latestRun.status)
        ? api<Phase2Run>(`/phase2-runs/${p.latestRun.id}/resume`,{method:"POST"})
        : api<Phase2Run>(`/phase2-runs/project/${p.id}`,{method:"POST",body:JSON.stringify({autoRetry:true})}),
        onSuccess:(_result,variables)=>{refresh(variables.p.id);message.success(variables.stopId?"已请求停止执行":"任务已提交");},onError:e=>message.error(e.message)});
    const remove=useMutation({mutationFn:(id:string)=>api(`/projects/${id}`,{method:"DELETE"}),onSuccess:()=>{refresh();message.success("项目已删除");},onError:e=>message.error(e.message)});
    const stop=(p:DashboardProject,id:string)=>Modal.confirm({title:"停止执行？",content:"终止当前生成任务，已生成的有效工件会保留。",okButtonProps:{danger:true},okText:"停止执行",cancelText:"取消",onOk:()=>execution.mutateAsync({p,stopId:id})});
    const start=(p:DashboardProject)=>{
        if(p.latestRun) Modal.confirm({title:"重新执行？",content:["FAILED","CANCELLED"].includes(p.latestRun.status)?"将从现有有效工件继续执行。":"将启动新一轮测试需求生成。",okText:"确认",cancelText:"取消",onOk:()=>execution.mutateAsync({p})});
        else execution.mutate({p});
    };
    const href=(p:DashboardProject)=>dashboardWorkbenchHref(p.id, params);
    const elapsed=(p:DashboardProject)=>{
        const r=p.latestRun, a=p.currentActivity; if(a?.type==="PUBLISH" && a.startedAt) return formatElapsed(Math.max(0,(a.finishedAt?Date.parse(a.finishedAt):now)-Date.parse(a.startedAt)));
        if(r?.elapsedMs===undefined || !r.startedAt) return "—";
        return formatElapsed(r.elapsedMs+(r.status==="RUNNING"?Math.max(0,now-query.dataUpdatedAt):0));
    };
    const actions=(p:DashboardProject)=>{
        const items=dashboardProjectMenuItems(p,user?.role);
        return <div className="project-actions">
        {canEdit && p.source==="MANUAL" && (isActive(p) && p.latestRun
            ? <Button type="text" danger loading={execution.isPending && execution.variables?.p.id===p.id} onClick={()=>stop(p,p.latestRun!.id)}>停止执行</Button>
            : <Button type="text" disabled={projectBusy(p)} loading={execution.isPending && execution.variables?.p.id===p.id} onClick={()=>start(p)}>{p.latestRun?"重新执行":"开始执行"}</Button>)}
        <Button type="text" icon={<OrderedListOutlined/>} onClick={()=>setLog(p)}>执行日志</Button>
        {items.length > 0 && <Dropdown trigger={["click"]} menu={{items,onClick:({key})=>{if(key==="edit")setEditor(p);else if(key==="delete")Modal.confirm({title:"删除项目？",content:"将永久删除项目、源文档、生成工件和评审记录。",okText:"删除",cancelText:"取消",okButtonProps:{danger:true},onOk:()=>remove.mutateAsync(p.id)});}}}>
            <Button type="text" aria-label={`${p.name} 更多操作`} icon={<EllipsisOutlined/>}/></Dropdown>}
    </div>;
    };
    const stats = query.data?.statistics, statCards = [
        {label:"项目总数",value:stats?.total,key:"",icon:<FolderOutlined/>,color:"blue"},
        {label:"执行中",value:stats?.running,key:"ACTIVE",icon:<PlayCircleOutlined/>,color:"blue"},
        {label:"已完成",value:stats?.completed,key:"SUCCEEDED",icon:<CheckCircleOutlined/>,color:"green"},
        {label:"已停止",value:stats?.stopped,key:"CANCELLED",icon:<StopOutlined/>,color:"gold"},
        {label:"执行失败",value:stats?.failed,key:"FAILED",icon:<WarningOutlined/>,color:"red"}
    ];
    const saved=(p:Project)=>{const wasNew=editor==="new";setEditor(null);refresh(p.id);if(wasNew)update({q:undefined,status:undefined,page:undefined});};
    return <ManagementLayout>
        <div className="management-title"><h1>项目管理</h1><p>管理测试需求生成项目及生成任务</p></div>
        <div className="project-statistics">{statCards.map(s=><button key={s.label} type="button" className={`project-stat ${status===s.key?"stat-selected":""}`} onClick={()=>update({status:s.key,page:undefined})}><span className={`stat-icon ${s.color}`}>{s.icon}</span><span><b>{s.label}</b><strong>{s.value??"—"}</strong></span></button>)}</div>
        <div className="project-toolbar"><Input placeholder="搜索项目名称" aria-label="搜索项目名称" value={search} allowClear prefix={<SearchOutlined/>} onChange={e=>setSearch(e.target.value)}/>
            <Select aria-label="项目状态" value={status} onChange={value=>update({status:value,page:undefined})} options={[{value:"",label:"全部状态"},{value:"ACTIVE",label:"执行中"},...Object.entries(labels).map(([value,v])=>({value,label:v.text}))]}/>
            <Segmented value={view} onChange={value=>update({view:value==="list"?"list":undefined})} options={[{value:"card",icon:<AppstoreOutlined/>,label:"",title:"卡片视图"},{value:"list",icon:<OrderedListOutlined/>,label:"",title:"列表视图"}]}/>
            {canEdit && <Button type="primary" icon={<PlusOutlined/>} onClick={()=>setEditor("new")}>新建项目</Button>}
        </div>
        {query.isPending && <Spin/>}{query.error && <Alert type="error" showIcon message={query.error.message} action={<Button onClick={()=>query.refetch()}>重试</Button>}/>}
        {query.data?.total===0 && <Empty description={q||status?"没有匹配的项目":"暂无项目"}/>}
        {query.data && query.data.total>0 && (view==="card" ? <div className="project-dashboard-region"><div className="project-dashboard-grid">{query.data.items.map(p=><Card key={p.id} className="dashboard-project-card">
            <div className="dashboard-project-header"><BrowseLink className="dashboard-project-name dashboard-project-card-link" to={href(p)} title={p.name}><span>{p.name}</span></BrowseLink>{statusBadge(p)}</div>
            <ProjectProgress project={p} elapsed={elapsed(p)}/><ProjectMetrics project={p}/>{actions(p)}
        </Card>)}</div></div> : <Table className="dashboard-table" rowKey="id" dataSource={query.data.items} pagination={false} scroll={{x:1100}} columns={[
            {title:"项目名称",dataIndex:"name",render:(_:unknown,p)=> <BrowseLink className="dashboard-project-name" to={href(p)}>{p.name}</BrowseLink>},
            {title:"状态",render:(_:unknown,p)=>statusBadge(p)},
            {title:"执行进度",width:310,render:(_:unknown,p)=><ProjectProgress project={p} elapsed={elapsed(p)}/>},
            {title:"测试需求数",render:(_:unknown,p)=>p.requirementCount??"—"},
            {title:"需求覆盖率",render:(_:unknown,p)=>projectCoverageText(p)},
            {title:"操作",render:(_:unknown,p)=>actions(p)}
        ]}/>)}
        {query.data && <div className="project-pagination"><Pagination current={query.data.page} total={query.data.total} pageSize={pageSize}
            showTotal={total=>`共 ${total} 个项目`} showSizeChanger pageSizeOptions={[...DASHBOARD_PAGE_SIZES]}
            locale={{items_per_page:"条/页",page_size:"每页项目数",prev_page:"上一页",next_page:"下一页",prev_5:"向前5页",next_5:"向后5页",prev_3:"向前3页",next_3:"向后3页"}}
            onChange={(value,size)=>update(size!==pageSize ? {page:undefined,pageSize:size===DASHBOARD_DEFAULT_PAGE_SIZE?undefined:String(size)} : {page:value>1?String(value):undefined})}/></div>}
        {editor && <ProjectEditorModal key={editor==="new"?"new":editor.id} project={editor==="new"?undefined:editor} onClose={()=>setEditor(null)} onSaved={saved}/>}
        {log && <ExecutionLogDrawer key={log.id} projectId={log.id} projectName={log.name} canStop={!!canEdit&&log.source==="MANUAL"} onStop={id=>stop(log,id)} stopping={execution.isPending} onClose={()=>setLog(null)}/>}
    </ManagementLayout>;
}
