import {BookOutlined, ClockCircleOutlined, DownloadOutlined, EditOutlined, EllipsisOutlined,
    FileTextOutlined, LayoutOutlined, SearchOutlined, ApartmentOutlined, UploadOutlined} from "@ant-design/icons";
import {Alert, Button, Input, Layout, Result, Space, Spin, Splitter} from "antd";
import {useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {api, type CurrentUser} from "./api";
import {ProjectIdentity} from "./projectIdentity";
import {type Bootstrap, createNavigation, MatrixNavigation, readBootstrap} from "./matrixNavigation";

type ResolvedRun = {projectId: string; runId: string; identity: CurrentUser};

export function MatrixIframeReview({renderReview}: {renderReview: (projectId: string, runId: string) => ReactNode}) {
    const [bootstrap, setBootstrap] = useState<Bootstrap>();
    const [navigation, setNavigation] = useState<ReturnType<typeof createNavigation>>();
    const [resolved, setResolved] = useState<ResolvedRun>();
    const [loadError, setLoadError] = useState("");
    const [startError, setStartError] = useState("");
    const [starting, setStarting] = useState(false);
    const origin = useRef<string>(undefined);
    const active = useRef<Bootstrap>(undefined);
    const navigationVersion = useRef(0);
    const startRequest = useRef<AbortController>(undefined);
    const startAccepted = useRef(false);

    useLayoutEffect(() => {
        if (window.parent === window) return;
        const config = new AbortController();
        let pending: MessageEvent | undefined;
        let resolving: AbortController | undefined;
        const receive = (event: MessageEvent) => {
            if (event.source !== window.parent) return;
            const message = readBootstrap(event.data);
            if (!message) return;
            if (!origin.current) { pending = event; return; }
            if (event.origin !== origin.current) return;
            const previous = active.current;
            active.current = message;
            const sameRun = previous?.projectId === message.projectId && previous.runId === message.runId;
            if (sameRun && previous.openRequirementId === message.openRequirementId) return;
            const version = ++navigationVersion.current;
            const parentOrigin = origin.current;
            setNavigation(createNavigation(message, payload => {
                if (version === navigationVersion.current && origin.current === parentOrigin) {
                    window.parent.postMessage(payload, parentOrigin);
                }
            }));
            if (sameRun) return;
            resolving?.abort();
            startRequest.current?.abort();
            startRequest.current = undefined;
            startAccepted.current = false;
            setStarting(false);
            setStartError("");
            setLoadError("");
            setResolved(undefined);
            setBootstrap(message);
            if (message.runId === null) return;
            const request = new AbortController();
            resolving = request;
            void (async () => {
                const run = await api<{projectId: string; runId: string}>("/matrix/planning/iframe-run", {
                    method: "POST", body: JSON.stringify({projectId: message.projectId, runId: message.runId}), signal: request.signal
                });
                const identity = await api<CurrentUser>("/auth/projects/" + encodeURIComponent(run.projectId), {signal: request.signal});
                if (!request.signal.aborted) setResolved({...run, identity});
            })().catch(error => {
                if (!request.signal.aborted) setLoadError(error instanceof Error ? error.message : "无法加载指定运行");
            });
        };
        window.addEventListener("message", receive);
        void api<{origin: string}>("/matrix/planning/iframe-config", {signal: config.signal})
            .then(result => {
                if (config.signal.aborted) return;
                origin.current = result.origin;
                if (pending) receive(pending);
                pending = undefined;
            }).catch(error => {
                if (!config.signal.aborted) setLoadError(error instanceof Error ? error.message : "无法加载 Matrix 对接配置");
            });
        return () => {
            window.removeEventListener("message", receive);
            config.abort();
            resolving?.abort();
            startRequest.current?.abort();
            origin.current = undefined;
            active.current = undefined;
        };
    }, []);

    async function start() {
        const message = active.current, target = origin.current;
        if (!message || message.runId !== null || !target || startRequest.current || startAccepted.current) return;
        const request = new AbortController();
        startRequest.current = request;
        setStarting(true);
        setStartError("");
        try {
            const result = await api<{projectId: string; sessionId: string}>("/matrix/planning/iframe-session", {
                method: "POST",
                headers: {"X-Access-Token": message.token},
                body: JSON.stringify({projectId: message.projectId}),
                signal: request.signal
            });
            if (request.signal.aborted) return;
            if (result.projectId !== message.projectId || typeof result.sessionId !== "string" || !result.sessionId.trim()) {
                throw new Error("Matrix 未返回有效的会话信息");
            }
            startAccepted.current = true;
            window.parent.postMessage({
                type: "matrix:planning:open-session", projectId: result.projectId, sessionId: result.sessionId
            }, target);
        } catch (error) {
            if (!request.signal.aborted) setStartError(error instanceof Error ? error.message : "无法启动 Matrix 会话");
        } finally {
            if (startRequest.current === request) {
                startRequest.current = undefined;
                setStarting(startAccepted.current);
            }
        }
    }

    if (window.parent === window) return <Result status="info" title="请从 Matrix 打开测试需求工作台"/>;
    if (loadError) return <Result status="error" title="无法加载测试需求工作台" subTitle={loadError}/>;
    if (bootstrap?.runId === null) return <EmptyMatrixReview starting={starting} error={startError} onStart={start}/>;
    if (resolved) return <ProjectIdentity.Provider value={resolved.identity}>
        <MatrixNavigation.Provider value={navigation}>
            {renderReview(resolved.projectId, resolved.runId)}
        </MatrixNavigation.Provider>
    </ProjectIdentity.Provider>;
    return <Spin fullscreen tip={bootstrap ? "正在加载指定运行" : "正在等待 Matrix 初始化"}/>;
}

function EmptyMatrixReview({starting, error, onStart}: {starting: boolean; error: string; onStart: () => void}) {
    return <Layout className="shell review-shell">
        <Layout className="review trace-review matrix-empty-review">
            <div className="workbench-summary">
                <div className="workbench-summary-copy"><strong>原始输入与测试需求双向追溯对比</strong>
                    <span>测试需求 <b>0</b> 项 · 关联动态用例 <b className="workbench-green">0</b> 个</span>
                </div>
                <div className="workbench-summary-actions">
                    <span className="workbench-coverage"><ClockCircleOutlined/> 需求覆盖率： <b>0%</b></span>
                    <div className="workbench-view">
                        <Button icon={<LayoutOutlined/>} type="text" aria-pressed="true">双栏对照</Button>
                        <Button icon={<ApartmentOutlined/>} type="text" disabled title="生成测试需求后可查看追踪拓扑图">追踪拓扑图</Button>
                    </div>
                </div>
            </div>
            <div className="review-main-reset">
                <Splitter className="review-main-splitter">
                    <Splitter.Panel defaultSize="49%" min={0}>
                        <EmptyPane kind="source" toolbar={<div className="requirement-toolbar source-toolbar">
                            <div className="source-toolbar-picker"><strong>源文档：</strong><Button disabled icon={<FileTextOutlined/>}>暂无原文档</Button></div>
                            <Input className="workbench-search" disabled prefix={<SearchOutlined/>} placeholder="搜索原文条款或关键字"/>
                        </div>}/>
                    </Splitter.Panel>
                    <Splitter.Panel defaultSize="51%" min={0}>
                        <EmptyPane kind="requirement" toolbar={<div className="requirement-toolbar">
                            <div className="requirement-toolbar-context"><strong>测试需求文档</strong>
                            </div>
                            <Space wrap className="requirement-toolbar-actions">
                                <Input className="workbench-search" disabled prefix={<SearchOutlined/>} placeholder="搜索需求 ID 或正文"/>
                                <Button disabled icon={<EditOutlined/>}>编辑文档</Button>
                                <Button disabled icon={<UploadOutlined/>}>上传需求文档</Button>
                                <Button disabled icon={<DownloadOutlined/>}>下载需求文档</Button>
                                <Button disabled icon={<EllipsisOutlined/>} aria-label="更多操作"/>
                            </Space>
                        </div>}>
                            <Button type="primary" loading={starting} disabled={starting} onClick={onStart}>执行测试需求智能生成</Button>
                            {error && <Alert type="error" showIcon message={error}/>}
                        </EmptyPane>
                    </Splitter.Panel>
                </Splitter>
            </div>
        </Layout>
    </Layout>;
}

function EmptyPane({kind, toolbar, children}: {kind: "source" | "requirement"; toolbar: ReactNode; children?: ReactNode}) {
    const source = kind === "source";
    return <div className={"review-workspace review-workspace-" + kind}>
        {toolbar}
        <div className="review-workspace-body">
            <div className="directory-hover-rail"><BookOutlined/><span className="directory-hover-rail-label">目录</span></div>
            <main className="review-workspace-document matrix-empty-pane">
                <div className="matrix-empty-content">
                    <div className="matrix-empty-icon" aria-hidden="true">{source ? <FileTextOutlined/> : <BookOutlined/>}</div>
                    <h2>{source ? "原文档内容为空" : "测试需求文档内容为空"}</h2>
                    <p>尚未执行测试策划的「测试需求智能生成」，{source ? "暂未解析或加载原始输入文档内容。" : "暂未生成测试需求章节与测试需求项。"}</p>
                    {children}
                </div>
            </main>
        </div>
    </div>;
}
