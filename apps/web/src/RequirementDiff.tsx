import {coverageRevisionDiff} from "./coverageRevisionDiff";
import {useProjectPageTitle} from "./projectPageTitle";
import {createDiffScrollSync, isScrollKey} from "./diffScroll";
import {BrowseButton, BrowseLink, pageHref, reviewHref, workbenchOriginParams} from "./navigation";
import {useEffect, useMemo, useRef, type ReactNode} from "react";
import {Alert, Button, Empty, Segmented, Select, Spin} from "antd";
import {ArrowLeftOutlined, HistoryOutlined, SwapOutlined} from "@ant-design/icons";
import {useQuery} from "@tanstack/react-query";
import {useLocation, useParams, useSearchParams} from "react-router-dom";
import {api, type Phase2Chapter, type Project, type RequirementChange, type RequirementDiff as Diff, type RequirementDiffAnnotation, type RequirementRevision, type TraceLink} from "./api";
import {Phase2DocumentRenderer} from "./Phase2DocumentRenderer";
import {countRevisionRequirements, newerRevisionId, revisionTime} from "./revisionDisplay";
import {changeMatchesKind, diffFacetSummary, isScopeChapter, isScopeOnlyChange} from "./diffFilters";
import {ProjectRevisionFrame} from "./ProjectLayout";

const LABEL: Record<string, string> = {ADDED: "新增", DELETED: "删除", MODIFIED: "修改", MOVED: "移动", RENUMBERED: "重编号", TRACE_CHANGED: "追溯变化", TABLE_CHANGED: "表格变化"};
const CHAPTER_BY_ARTIFACT: Record<string, string> = {
    "chapter1-scope.json": "1 范围", "chapter2-system-overview.json": "2 系统概述", "hardware-interface-model.json": "3.1 硬件接口",
    "functional-test-content.json": "4.1 功能测试", "functional-other-content.json": "4.1 功能测试",
    "performance-test-content.json": "4.2 性能测试", "interface-test-content.json": "4.3 接口测试",
    "reliability-safety-test-content.json": "4.4 可靠性安全性测试", "margin-test-content.json": "4.5 余量测试",
    "boundary-test-content.json": "4.6 边界测试", "data-processing-test-content.json": "4.7 数据处理测试",
    "recovery-test-content.json": "4.8 恢复性测试", "strength-test-content.json": "4.9 强度测试",
    "phase2-test-traceability.json": "6 测试需求覆盖性说明"
};
const FIELD_LABEL: Record<string, string> = {businessId: "需求编号", number: "章节位置", title: "标题", parentId: "所属章节", artifact: "需求类别", content: "需求内容", sourceRefs: "追溯来源",
    document_id: "文档标识", document_version: "文档版本", software_name_and_id: "软件名称和标识", model_name: "委托单位", client_address: "委托单位地址",
    system_name: "适用系统", csci_names: "软件配置项", code_version: "代码版本", processor_type: "处理器类型", processor_frequency: "处理器主频"};
const fieldLabel = (field: string) => {
    const normalized = field.startsWith("content.") ? field.slice(8).split(".")[0].split("[")[0] : field;
    return FIELD_LABEL[field] || FIELD_LABEL[normalized] || normalized.replaceAll("_", " ")
};
const displayChangeNode = (change: RequirementChange, hideScope: boolean) =>
    hideScope ? [change.after, change.before].find(node => node && !isScopeChapter(node.artifact, node.number))
        : change.after || change.before;
const chapterLabel = (change: RequirementChange, hideScope: boolean) => {
    const node = displayChangeNode(change, hideScope);
    return node?.artifact && CHAPTER_BY_ARTIFACT[node.artifact] || change.chapterNumber || "其他变更"
};

function DiffVersionHeader({revision, chapters, newerId, side}: {
    revision?: RequirementRevision;
    chapters?: Phase2Chapter[];
    newerId?: string;
    side: "left" | "right";
}) {
    const newer = Boolean(newerId && newerId === revision?.id);
    return <div className={`diff-pane-title diff-pane-title-${side}`}>
        {revision && <>
            <div className="diff-pane-version">
                <time dateTime={revision.publishedAt || revision.createdAt || undefined}>{revisionTime(revision, true) || "—"}</time>
                {chapters && <small>共 {countRevisionRequirements(chapters)} 项需求</small>}
            </div>
            {newerId && <span className={`diff-version-relation${newer ? " is-newer" : ""}`}>
                {side === "left" ? "对比版本一" : "对比版本二"}
            </span>}
        </>}
    </div>
}

export function RequirementDiffPage() {
    const location = useLocation();
    const {id = ""} = useParams(), [params, setParams] = useSearchParams();
    const fromId = params.get("from") || undefined, toId = params.get("to") || undefined,
        kind = params.get("kind") || undefined, onlyChanged = params.get("onlyChanged") === "true",
        selectedUid = params.get("entityUid") || undefined;
    const update = (values: Record<string, string | undefined>, replace = false) => setParams(current => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key) }
        return next;
    }, {replace});
    const leftPane = useRef<HTMLElement>(null), rightPane = useRef<HTMLElement>(null), scrollSync = useRef(createDiffScrollSync()), restoredLocation = useRef("");
    const project = useQuery({queryKey: ["project", id], queryFn: () => api<Project>(`/projects/${id}`)});
    const inFrame = typeof window !== "undefined" && window.self !== window.top;
    const hideScope = inFrame && project.data?.source === "MATRIX";
    const embedded = inFrame && (!project.data || hideScope);
    useProjectPageTitle(project.data?.name, "修订历史");
    const revisions = useQuery({queryKey: ["requirement-revisions", id], queryFn: () => api<RequirementRevision[]>(`/projects/${id}/requirement-revisions`)});
    const invalidVersion = Boolean(revisions.data && ((fromId && !revisions.data.some(item => item.id === fromId)) || (toId && !revisions.data.some(item => item.id === toId))));
    const actualFrom = revisions.data?.find(item => item.id === fromId)?.id || revisions.data?.[0]?.id, actualTo = revisions.data?.find(item => item.id === toId)?.id || revisions.data?.at(-1)?.id;
    const diffHref = (entityUid?: string) => pageHref(`/projects/${encodeURIComponent(id)}/requirement-diff`, {from: actualFrom, to: actualTo, entityUid}, params.toString());
    const diff = useQuery({queryKey: ["requirement-diff", id, actualFrom, actualTo], enabled: Boolean(actualFrom && actualTo),
        queryFn: () => api<Diff>(`/projects/${id}/requirement-diff?from=${encodeURIComponent(actualFrom!)}&to=${encodeURIComponent(actualTo!)}`)});
    const left = useQuery({queryKey: ["revision-document", id, actualFrom], enabled: Boolean(actualFrom), queryFn: () => api<{chapters: Phase2Chapter[]; links: TraceLink[]}>(`/projects/${id}/requirement-revisions/${actualFrom}/document`)});
    const right = useQuery({queryKey: ["revision-document", id, actualTo], enabled: Boolean(actualTo), queryFn: () => api<{chapters: Phase2Chapter[]; links: TraceLink[]}>(`/projects/${id}/requirement-revisions/${actualTo}/document`)});
    const changesInScope = useMemo(() => (diff.data?.changes || [])
        .filter(change => !hideScope || !isScopeOnlyChange(change)), [diff.data, hideScope]);
    const visible = useMemo(() => changesInScope.filter(change => changeMatchesKind(change, kind)), [changesInScope, kind]);
    const facetSummary = useMemo<Record<string, number>>(() => {
        if (!hideScope) return diffFacetSummary(changesInScope, diff.data?.summary || {});
        const counts: Record<string, number> = {};
        for (const change of changesInScope) counts[change.type] = (counts[change.type] || 0) + 1;
        return diffFacetSummary(changesInScope, counts)
    }, [changesInScope, diff.data?.summary, hideScope]);
    const hiddenSelection = hideScope && selectedUid &&
        diff.data?.changes.some(change => change.entityUid === selectedUid && isScopeOnlyChange(change));
    const selected = visible.find(item => item.entityUid === selectedUid);
    const groups = useMemo(() => {
        const labels = new Map<string, RequirementChange[]>();
        for (const change of visible) {
            const chapter = chapterLabel(change, hideScope);
            if (!labels.has(chapter)) labels.set(chapter, []);
            labels.get(chapter)!.push(change)
        }
        return Array.from(labels, ([chapter, items]) => ({chapter, items}))
    }, [visible, hideScope]);
    const options = revisions.data?.map(item => ({
        value: item.id, label: revisionTime(item, true) || item.versionLabel
    }));
    const changedArtifacts = new Set(visible.flatMap(item => [item.before?.artifact, item.after?.artifact]).filter(Boolean));
    const coverageChanges = useMemo(() => left.data && right.data ? coverageRevisionDiff(left.data.chapters, right.data.chapters) : [], [left.data, right.data]);
    if (coverageChanges.length) changedArtifacts.add("phase2-test-traceability.json");
    const chapters = (value?: {chapters: Phase2Chapter[]}) => (value?.chapters || []).filter(chapter =>
        (!hideScope || !isScopeChapter(chapter.artifact, chapter.number)) &&
        (!onlyChanged || changedArtifacts.has(chapter.artifact)));
    const emptyComparison = onlyChanged && diff.data && !visible.length && !coverageChanges.length;
    const annotations = (side: "before" | "after"): RequirementDiffAnnotation[] => visible.flatMap(change => {
        const node = side === "before" ? change.before : change.after;
        const changedValues = (change.leafChanges || []).map(item => side === "before" ? item.before : item.after).filter(value => typeof value === "string" || typeof value === "number").map(String);
        const counterpart = side === "before" ? change.after : change.before;
        return node ? [{entityUid: change.entityUid, nodeId: node.id, businessId: node.businessId, nodeType: node.nodeType, type: change.type, side, segments: change.textSegments, changedFields: change.changedFields, changedValues, leafChanges: change.leafChanges, tableChanges: change.tableChanges, sourceRefs: node.sourceRefs || [], counterpartSourceRefs: counterpart?.sourceRefs || []}] : []
    });
    const scrollTarget = (pane: HTMLElement | null, change: RequirementChange, side: "before" | "after") => {
        if (!pane) return;
        const node = side === "before" ? change.before : change.after;
        const entitySelector = `[data-entity-uid="${CSS.escape(change.entityUid)}"]`;
        const tablePath = change.tableChanges?.[0]?.path;
        const changedField = change.leafChanges?.find(item => item.path.startsWith("content.") && !Array.isArray(side === "before" ? item.before : item.after))?.path.slice(8);
        let target = node && tablePath ? pane.querySelector<HTMLElement>(`${entitySelector}[data-diff-table-path="${CSS.escape(tablePath)}"]`) : null;
        if (!target && node && changedField) target = pane.querySelector<HTMLElement>(`${entitySelector} [data-diff-field="${CSS.escape(changedField)}"]`);
        if (!target && node) target = pane.querySelector<HTMLElement>(entitySelector);
        if (!target && change.parentAnchor) target = pane.querySelector<HTMLElement>(`[data-requirement-id="${CSS.escape(change.parentAnchor)}"]`);
        if (!target) {
            const artifact = side === "before" ? change.before?.artifact || change.after?.artifact : change.after?.artifact || change.before?.artifact;
            if (artifact) target = pane.querySelector<HTMLElement>(`[data-artifact="${CSS.escape(artifact)}"]`)
        }
        if (!target) return;
        const paneRect = pane.getBoundingClientRect(), targetRect = target.getBoundingClientRect();
        pane.scrollTo({top: pane.scrollTop + targetRect.top - paneRect.top - pane.clientHeight * .2, behavior: "instant"})
    };
    const selectChange = (change: RequirementChange) => {
        scrollSync.current.claim(null);
        scrollTarget(leftPane.current, change, "before");
        scrollTarget(rightPane.current, change, "after");
    };
    useEffect(() => {
        // Restore each navigation once, after both documents render. Refetching data
        // must not take the viewport away from a reader who has started scrolling.
        const key = JSON.stringify([location.key, id, actualFrom, actualTo, selectedUid, onlyChanged]);
        if (restoredLocation.current === key || !selected || !left.data || !right.data) return;
        const frame = requestAnimationFrame(() => {
            restoredLocation.current = key;
            selectChange(selected);
        });
        return () => cancelAnimationFrame(frame);
    }, [location.key, id, actualFrom, actualTo, selectedUid, selected, left.data, right.data, onlyChanged]);
    const claimScroll = (pane: HTMLElement) => { scrollSync.current.claim(pane) };
    const syncByAnchor = (source: HTMLElement, target: HTMLElement | null) => {
        // Only real input changes the owner. Programmatic scroll events in the
        // follower can arrive several frames later and must never feed back.
        scrollSync.current.sync(source, target);
    };
    const fromRevision = diff.data?.from ?? revisions.data?.find(item => item.id === actualFrom);
    const toRevision = diff.data?.to ?? revisions.data?.find(item => item.id === actualTo);
    const newerId = newerRevisionId(fromRevision, toRevision);
    const sourceHref = (link: TraceLink) => reviewHref(id, {...workbenchOriginParams(params), documentId: link.sourceNode.document?.id, sourceNodeId: link.sourceNodeId});
    const frame = (content: ReactNode) => <ProjectRevisionFrame projectId={id} projectName={project.data?.name} status={project.data?.status} runStatus={project.data?.runs[0]?.status} embedded={embedded}>
        <div className="requirement-diff-page">{content}</div>
    </ProjectRevisionFrame>;
    if (revisions.isLoading || (inFrame && project.isLoading)) return frame(<Spin fullscreen/>);
    if (revisions.error) return frame(<Alert type="error" message="需求版本加载失败" description={revisions.error.message}/>);
    if (!revisions.data?.length) return frame(<Empty className="revision-history-empty" description="暂无已保存的修订版本"/>);
    return frame(<>
        <section className="requirement-diff-context-bar">
            <div className="requirement-diff-title">
                {embedded && <><BrowseButton icon={<ArrowLeftOutlined/>} to={reviewHref(id, workbenchOriginParams(params))}>返回测试需求文档</BrowseButton><h1><HistoryOutlined/>修订历史</h1></>}
                <span className="diff-project-summary" title={project.data?.name}>
                    {embedded && project.data?.name && <span>{project.data.name} · </span>}共 <b>{revisions.data?.length ?? 0}</b> 个已保存版本
                </span>
            </div>
            <div className="diff-version-controls">
                <div className="diff-version-comparison">
                    <label><span>对比版本一</span><Select aria-label="对比版本一" value={actualFrom} options={options}
                        onChange={value => update({from: value, entityUid: undefined})} className="revision-select"/></label>
                    <Button className="revision-swap" aria-label="交换对比版本" disabled={!actualFrom || !actualTo}
                            icon={<SwapOutlined/>} onClick={() => update({from: actualTo, to: actualFrom, entityUid: undefined})}/>
                    <label><span>对比版本二</span><Select aria-label="对比版本二" value={actualTo} options={options}
                        onChange={value => update({to: value, entityUid: undefined})} className="revision-select"/></label>
                </div>
                <Segmented aria-label="对比范围" value={onlyChanged ? "changed" : "full"}
                    options={[{label: "全文对比", value: "full"}, {label: "仅看变更处", value: "changed"}]}
                    onChange={value => update({onlyChanged: String(value === "changed")})}/>
            </div>
        </section>
        {invalidVersion && <Alert type="warning" message="链接指定的版本已不存在，已显示可用版本"/>}
        {selectedUid && diff.data && !selected && <Alert type="warning" message={hiddenSelection ? "链接指向第一章，该章节在嵌入视图中隐藏" : "链接指定的变更不存在或已被筛选条件隐藏"}/>}
        {diff.error && <Alert type="error" message="版本对比加载失败" description={diff.error.message}/>}
        <div className="requirement-diff-body">
            <aside className="requirement-diff-directory">
                <h3>变更目录</h3>
                <div className="diff-summary" role="group" aria-label="按变更类型筛选">
                    <Button size="small" aria-pressed={!kind} onClick={() => update({kind: undefined, entityUid: undefined})}>
                        全部 {changesInScope.length}
                    </Button>
                    {Object.entries(LABEL).map(([value, label]) => {
                        const count = facetSummary[value];
                        return count ? <Button key={value} size="small" aria-pressed={kind === value}
                            onClick={() => update({kind: value, entityUid: undefined})}>{label} {count}</Button> : null
                    })}
                </div>
                {coverageChanges.length > 0 && <section className="diff-directory-group">
                    <h4>6 测试需求覆盖状态变化 ({coverageChanges.length})</h4>
                    {coverageChanges.map(change => <div className="diff-change-item" key={change.sourceRef}>
                        <span className="diff-change-details">
                            <span className="diff-change-number">{change.sectionNumber} {change.sectionTitle}</span>
                            <small>{change.beforeStatus} → {change.afterStatus}</small>
                        </span>
                    </div>)}
                </section>}
                {!visible.length ? !coverageChanges.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="两个版本没有符合条件的变化"/> :
                    groups.map(group => <section className="diff-directory-group" key={group.chapter}>
                        <h4>{group.chapter}</h4>
                        {group.items.map(change => {
                            const node = displayChangeNode(change, hideScope);
                            const label = node?.nodeType === "section" ? `${node.number} ${node.title}` : node?.businessId;
                            return <BrowseLink to={diffHref(change.entityUid)}
                                className={`diff-change-item${selectedUid === change.entityUid ? " is-selected" : ""}`}
                                key={`${change.entityUid}-${change.type}`}>
                                <span className="diff-change-kind">{LABEL[kind || change.type]}</span>
                                <span className="diff-change-details">
                                    <span className="diff-change-number">{label}</span>
                                    <small>{node?.nodeType === "section" ? "文档章节" : node?.title}</small>
                                    <em>{(change.changedFields || []).map(fieldLabel).join("、") || "整条需求"}</em>
                                </span>
                            </BrowseLink>
                        })}
                    </section>)}
            </aside>
            <div role="region" aria-label="版本对比文档" className={`requirement-diff-documents${emptyComparison ? " is-empty" : ""}`}>
                <DiffVersionHeader side="left" revision={fromRevision} chapters={left.data?.chapters} newerId={newerId}/>
                <DiffVersionHeader side="right" revision={toRevision} chapters={right.data?.chapters} newerId={newerId}/>
                {emptyComparison ? <Empty className="diff-empty-comparison" image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="当前筛选范围内没有可对比的变更"/> : <>
                    <section className="diff-pane-left" ref={leftPane} tabIndex={0}
                        onWheel={event => claimScroll(event.currentTarget)} onPointerDown={event => claimScroll(event.currentTarget)}
                        onTouchStart={event => claimScroll(event.currentTarget)} onKeyDown={event => { if (isScrollKey(event.key)) claimScroll(event.currentTarget) }}
                        onScroll={event => syncByAnchor(event.currentTarget, rightPane.current)}>
                        {selected && !selected.before && <div className="diff-document-placeholder">{diff.data?.from.versionLabel} 中不存在此需求</div>}
                        <Phase2DocumentRenderer mode="diff-before" chapters={chapters(left.data)} links={left.data?.links || []}
                            diffAnnotations={annotations("before")} selectedEntityUid={selectedUid} sourceHref={sourceHref}
                            onSource={() => undefined} onEvaluate={() => undefined} hideTitle={hideScope} readOnly/>
                    </section>
                    <section className="diff-pane-right" ref={rightPane} tabIndex={0}
                        onWheel={event => claimScroll(event.currentTarget)} onPointerDown={event => claimScroll(event.currentTarget)}
                        onTouchStart={event => claimScroll(event.currentTarget)} onKeyDown={event => { if (isScrollKey(event.key)) claimScroll(event.currentTarget) }}
                        onScroll={event => syncByAnchor(event.currentTarget, leftPane.current)}>
                        {selected && !selected.after && <div className="diff-document-placeholder">{diff.data?.to.versionLabel} 中已删除此需求</div>}
                        <Phase2DocumentRenderer mode="diff-after" chapters={chapters(right.data)} links={right.data?.links || []}
                            diffAnnotations={annotations("after")} selectedEntityUid={selectedUid} sourceHref={sourceHref}
                            onSource={() => undefined} onEvaluate={() => undefined} hideTitle={hideScope} readOnly/>
                    </section>
                </>}
            </div>
        </div>
    </>)
}
