import {useEffect, useMemo, useRef, useState} from "react";
import {Alert, Button, Checkbox, Drawer, Empty, Input, Progress, Select, Space, Tag, message} from "antd";
import {DownloadOutlined, SearchOutlined} from "@ant-design/icons";
import {useQuery} from "@tanstack/react-query";
import {api, type Phase2Run, type RunEvent, type RunEventHistory} from "./api";
import {mergeRunEvents, runWarningDetails, isTerminalRunStatus} from "./runLogDetails";
import {eventText} from "./runEventText";
import {formatElapsed, elapsedMilliseconds} from "./runMetrics";

/** Use the browser's local timezone consistently in the drawer and exported log. */
export function formatExecutionTimestamp(value?: string) {
    if (!value || !Number.isFinite(Date.parse(value))) return "—";
    const d = new Date(value), pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function eventLevel(event: RunEvent) {
    if (event.type === "run.failed" || event.type === "run.attempt_failed" || event.type.includes("error")) return "ERROR";
    if (event.type.includes("warning") || runWarningDetails(event.payload).warnings.length) return "WARN";
    return "INFO";
}
export function matchesExecutionLog(event: RunEvent, search: string, level: string) {
    const query = search.trim().toLowerCase();
    return (!level || eventLevel(event) === level) && (!query ||
        `${formatExecutionTimestamp(event.createdAt)} ${eventText(event)} ${JSON.stringify(event.payload)}`.toLowerCase().includes(query));
}
export async function readRunHistory(runId: string, signal?: AbortSignal) {
    let after = "", rows: RunEvent[] = [];
    while (!signal?.aborted) {
        const result = await api<RunEventHistory>(`/phase2-runs/${runId}/event-history?limit=500${after ? "&after="+encodeURIComponent(after) : ""}`, {signal});
        rows = mergeRunEvents(rows, result.items);
        if (!result.hasMore || !result.nextCursor || result.nextCursor === after) return rows;
        after = result.nextCursor;
    }
    return rows;
}
export function useExecutionEvents(run?: Phase2Run) {
    const [events, setEvents] = useState<RunEvent[]>([]), [error, setError] = useState(""), [connection, setConnection] = useState(""), [state, setState] = useState<Phase2Run>();
    const active = run?.status === "QUEUED" || run?.status === "RUNNING";
    useEffect(() => {
        setEvents([]); setError(""); setState(undefined);
        if (!run?.id) return;
        const controller = new AbortController(); let source: EventSource | undefined;
        const load = () => readRunHistory(run.id, controller.signal).then(rows => {
            if (!controller.signal.aborted) setEvents(previous => mergeRunEvents(previous, rows));
        }).catch(err => {if (!controller.signal.aborted) setError(err.message);});
        void load();
        if (active) {
            setConnection("正在连接实时日志");
            source = new EventSource(`/api/phase2-runs/${run.id}/events`);
            source.addEventListener("run-events", raw => {
                if (controller.signal.aborted) return;
                const rows = JSON.parse((raw as MessageEvent).data) as RunEvent[];
                setEvents(previous => mergeRunEvents(previous, rows)); setConnection("实时日志已连接");
            });
            source.addEventListener("run-state", raw => {
                const value = JSON.parse((raw as MessageEvent).data) as Partial<Phase2Run>;
                if (!controller.signal.aborted && value?.id === run.id) {
                    setState(previous => ({...(previous ?? run), ...value}));
                    if (value.status && isTerminalRunStatus(value.status)) {setConnection("任务已结束"); source?.close(); void load();}
                }
            });
            source.onerror = () => {if (!controller.signal.aborted) setConnection("实时日志连接中断，正在重连");};
        } else setConnection("历史执行记录");
        return () => {controller.abort(); source?.close();};
    }, [run?.id, active]);
    return {events, error, connection, state};
}
export function ExecutionLogDrawer({projectId, projectName, onClose, onStop, canStop, stopping}: {
    projectId: string; projectName: string; onClose: () => void; onStop: (id: string) => void; canStop: boolean; stopping: boolean
}) {
    const history = useQuery({queryKey: ["run-history", projectId], queryFn: () => api<(Phase2Run & {createdAt?: string; sourceVersion?: number})[]>(`/projects/${projectId}/run-history`), refetchInterval: 3000});
    const [selected, setSelected] = useState<string>(), [search, setSearch] = useState(""), [level, setLevel] = useState(""), [autoScroll, setAutoScroll] = useState(true), [tick, setTick] = useState(0);
    const run = history.data?.find(r => r.id === selected) ?? history.data?.[0];
    const {events, error, connection, state} = useExecutionEvents(run);
    const current = run && state && state.id === run.id ? {...run, ...state, progress: run.progress} : run;
    const clockAt = useRef(performance.now()); useEffect(() => {clockAt.current = performance.now();}, [run?.elapsedMs, state?.elapsedMs]);
    useEffect(() => {const timer = setInterval(() => setTick(t => t+1), 1000); return () => clearInterval(timer);}, []);
    const elapsed = elapsedMilliseconds(current?.elapsedMs, current?.status, clockAt.current);
    const filtered = useMemo(() => events.filter(e => matchesExecutionLog(e, search, level)), [events, level, search]);
    const scroll = useRef<HTMLDivElement>(null);
    useEffect(() => {if (autoScroll && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;}, [filtered.length, autoScroll]);
    const [downloading, setDownloading] = useState(false);
    const download = async () => {
        if (!run) return;
        setDownloading(true);
        try {
            const all = await readRunHistory(run.id);
            const text = all.map(e => `[${formatExecutionTimestamp(e.createdAt)}] [${eventLevel(e)}] ${eventText(e)} ${JSON.stringify(e.payload)}`).join("\n");
            const url = URL.createObjectURL(new Blob([text], {type: "text/plain;charset=utf-8"}));
            const link = document.createElement("a"); link.href = url; link.download = `execution-${run.id}.log`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (err) {message.error(err instanceof Error ? err.message : "下载日志失败");}
        finally {setDownloading(false);}
    };
    const active = current?.status === "RUNNING" || current?.status === "QUEUED";
    const labels: Record<string,string> = {RUNNING:"生成中",QUEUED:"排队中",SUCCEEDED:"已完成",CANCELLED:"已停止",FAILED:"执行失败"};
    return <Drawer width="min(760px, 100vw)" open onClose={onClose} title="执行日志" className="execution-drawer">
        <div className="execution-heading"><h2>{projectName}</h2>{current && <Tag color={active ? "blue" : current.status === "SUCCEEDED" ? "green" : current.status === "FAILED" ? "red" : "default"}>{labels[current.status] ?? current.status}</Tag>}</div>
        {history.error && <Alert type="error" message={history.error.message}/>}
        {!run ? <Empty description={history.isPending ? "正在加载执行记录" : "暂无执行记录"}/> : <>
            <Progress percent={current?.progress ?? 0} status={current?.status === "FAILED" ? "exception" : active ? "active" : "normal"}/>
            <div className="execution-times"><span>开始时间：{formatExecutionTimestamp(current?.startedAt)}</span><span>执行时长：{elapsed === undefined ? "—" : formatElapsed(elapsed)}</span></div>
            <div className="execution-tools"><Select aria-label="执行记录" value={run.id} onChange={setSelected} options={history.data?.map((r,i) => ({value:r.id, label:`${i === 0 ? "本次执行" : "历史执行"} · ${formatExecutionTimestamp(r.startedAt ?? r.createdAt)}`}))}/>
                <Button icon={<DownloadOutlined/>} loading={downloading} onClick={() => void download()}>下载日志</Button></div>
            <Space.Compact block><Input allowClear value={search} placeholder="搜索日志或日期时间" prefix={<SearchOutlined/>} onChange={e=>setSearch(e.target.value)}/>
                <Select aria-label="日志级别" value={level} onChange={setLevel} options={["","INFO","WARN","ERROR"].map(v=>({value:v,label:v || "全部级别"}))}/></Space.Compact>
            {error && <Alert type="warning" message={error}/>}
            <div ref={scroll} className="execution-log-scroll">{filtered.length ? filtered.map(e => <div className="execution-log-row" key={e.id}>
                <time dateTime={e.createdAt}>{formatExecutionTimestamp(e.createdAt).split(" ").map((part,i) => <span key={i}>{i > 0 ? ` ${part}` : part}</span>)}</time><span className={`log-level ${eventLevel(e).toLowerCase()}`}>{eventLevel(e)}</span>
                <div>{eventText(e)}{runWarningDetails(e.payload).warningCount > 0 && <details><summary>详情</summary>{runWarningDetails(e.payload).warnings.map((w,i) => <p key={i}>{w}</p>)}{runWarningDetails(e.payload).detailsPath && <p>完整警告请在生成工件中查看：{runWarningDetails(e.payload).detailsPath}</p>}</details>}</div></div>) : <Empty description={events.length ? "无匹配日志" : "等待任务日志"}/>}</div>
            <div className="execution-tools"><Checkbox checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)}>自动滚动</Checkbox>
                {active && canStop && <Button danger loading={stopping} onClick={() => onStop(run.id)}>停止执行</Button>}</div>
            <small className="execution-connection">{connection}</small>
        </>}
    </Drawer>;
}
