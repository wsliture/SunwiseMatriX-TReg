import {type Chapter, partialHint, statusLabel} from "./Coverage";
import {CaseBadge, caseTitle, type DynamicCase, type indexCases} from "./DynamicCases";
import {MatrixNavigation, validItemId} from "./matrixNavigation";
import {useContext, useMemo, useState} from "react";
import {ApartmentOutlined, BookOutlined, ExperimentOutlined, FileTextOutlined, FullscreenExitOutlined,
    FullscreenOutlined, MinusOutlined, PlusOutlined, ReloadOutlined, UnorderedListOutlined,
    ZoomInOutlined, ZoomOutOutlined} from "@ant-design/icons";
import {Button, Checkbox, Empty, Tooltip} from "antd";
import type {ReviewData, RequirementNode} from "./api";

type Location = {caseGap?: boolean; documentId?: string; sourceNodeId?: string; requirementId?: string};
type GraphInput = Pick<ReviewData, "documents" | "links" | "requirements">;
type Tier = "document" | "section" | "requirement" | "testcase";
const emptyCases = {unmatched: [], count: 0, byNode: new Map<string, DynamicCase[]>()};
const columns = {
    document: {x: 28, width: 224, height: 68, label: "① 需求规格文档"},
    section: {x: 316, width: 248, height: 60, label: "② 需求规格功能章节"},
    requirement: {x: 632, width: 266, height: 64, label: "③ 测试需求"},
    testcase: {x: 964, width: 264, height: 58, label: "④ 测试用例"}
};
type Card = {caseGap?: boolean; gap?: Chapter; test?: DynamicCase; key: string; tier: Tier; title: string; badge: string; count?: string; expandable?: boolean; location: Location};
type Box = Card & {y: number};
type Edge = {from: Box; to: Box; secondary: boolean};

export function buildTopology({documents, requirements, links}: GraphInput, gaps?: Map<string, Chapter>) {
    const targets = new Map<string, Set<string>>();
    for (const link of links) {
        const ids = targets.get(link.sourceNodeId) ?? new Set<string>();
        ids.add(link.targetNodeId);
        targets.set(link.sourceNodeId, ids);
    }
    const linked = new Set<string>();
    const roots = documents.map(doc => {
        const sections = doc.nodes.flatMap(node => {
            const ids = targets.get(node.id);
            const chapter = gaps?.get(node.id);
            const gap = chapter && chapter.coverageStatus === "uncovered" ? chapter : undefined;
            const items = ids ? requirements.filter(item => ids.has(item.id)) : [];
            if (!items.length && !gap) return [];
            items.forEach(item => linked.add(item.id));
            return [{node, items, gap}];
        });
        return {doc, sections};
    });
    // Put the main source before supporting files without traceable headings.
    roots.sort((a, b) => Number(!a.sections.length) - Number(!b.sections.length));
    const sections = roots.flatMap(root => root.sections);
    const defaults = new Set(roots.map(root => root.doc.id));
    defaults.add("unlinked");
    sections.forEach(section => defaults.add(section.node.id));
    return {roots, sections, defaults, unlinked: requirements.filter(item => !linked.has(item.id))};
}

export function layoutTopology(graph: ReturnType<typeof buildTopology>, expanded: Set<string>, byNode = emptyCases.byNode, missing?: Set<string>) {
    const boxes: Box[] = [];
    const edges: Edge[] = [];
    const placed = new Map<string, Box>();
    let cursor = 44;
    function place(card: Card, children: Box[] = []) {
        const height = columns[card.tier].height;
        const y = children.length ? (children[0].y + children[children.length - 1].y) / 2 : cursor + height / 2;
        cursor = Math.max(cursor, y + height / 2 + 14);
        const box = {...card, y};
        boxes.push(box);
        return box;
    }
    function placeRequirement(item: RequirementNode, source?: Location) {
        const tests = byNode.get(item.id) ?? [];
        const children = expanded.has(item.id) ? tests.map(test => place({
            key: JSON.stringify([item.id, test.caseId]), tier: "testcase", test,
            title: test.caseName, badge: test.caseId, location: {requirementId: item.id}
        })) : [];
        const caseGap = missing?.has(item.id);
        if (caseGap && expanded.has(item.id)) children.push(place({
            key: "missing-case:" + item.id, tier: "testcase", caseGap, badge: "⚠ 未覆盖",
            title: "尚未关联动态测试用例", location: {caseGap, requirementId: item.id}
        }));
        const box = place({tier: "requirement", caseGap, expandable: caseGap || tests.length > 0, key: item.id, title: item.title, badge: item.businessId,
            count: caseGap ? "⚠ 未覆盖用例" : source ? undefined : "未关联章节", location: {...source, requirementId: item.id}}, children);
        children.forEach(to => edges.push({from: box, to, secondary: !!caseGap}));
        placed.set(item.id, box);
        return box;
    }
    for (const {doc, sections} of graph.roots) {
        const children: Box[] = [];
        if (expanded.has(doc.id)) for (const {node, items, gap} of sections) {
            const source = {documentId: doc.id, sourceNodeId: node.id};
            const visible = expanded.has(node.id) ? items : [];
            const own = visible.filter(item => !placed.has(item.id)).map(item => placeRequirement(item, source));
            const notice = gap && expanded.has(node.id) ? place({
                tier: "requirement", key: "gap:" + node.id, gap, badge: "覆盖状态",
                title: statusLabel(gap), location: source
            }) : undefined;
            if (notice) own.push(notice);
            const section = place({tier: "section", gap, key: node.id, badge: "功能章节", expandable: true,
                title: [node.number, node.title].filter(Boolean).join(" "), count: gap ? statusLabel(gap) : items.length + " 需求",
                location: {...source, requirementId: gap ? undefined : items[0]?.id}}, own);
            children.push(section);
            if (notice) edges.push({from: section, to: notice, secondary: true});
            for (const item of visible) {
                const to = placed.get(item.id)!;
                edges.push({from: section, to, secondary: to.location.sourceNodeId !== node.id});
            }
        }
        const root = place({tier: "document", key: doc.id, title: doc.name, badge: "需求规格",
            expandable: sections.length > 0, count: sections.length + " 章节", location: {documentId: doc.id}}, children);
        children.forEach(to => edges.push({from: root, to, secondary: false}));
        cursor += 16;
    }
    if (expanded.has("unlinked")) graph.unlinked.forEach(item => placeRequirement(item));
    return {boxes, edges, height: cursor + 24};
}

export function TraceTopology({missing, coverageIndex, uncovered = 0, documents, requirements, links, cases = emptyCases, onOpen}: GraphInput & {missing?: Set<string>; coverageIndex?: Map<string, Chapter>; uncovered?: number; cases?: ReturnType<typeof indexCases>; onOpen: (target: Location) => void}) {
    const navigation = useContext(MatrixNavigation);
    const [showMissing, setShowMissing] = useState(false);
    const gaps = showMissing ? missing : undefined;
    const [showGaps, setShowGaps] = useState(false);
    const graph = useMemo(() => buildTopology({documents, requirements, links}, showGaps ? coverageIndex : undefined),
        [documents, requirements, links, showGaps, coverageIndex]);
    const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
    const [zoom, setZoom] = useState(100);
    const [hover, setHover] = useState<string>();
    const expanded = useMemo(() => {
        const keys = new Set(graph.defaults);
        requirements.forEach(item => keys.add(item.id));
        overrides.forEach((open, key) => open ? keys.add(key) : keys.delete(key));
        return keys;
    }, [graph, overrides, requirements]);
    const layout = useMemo(() => layoutTopology(graph, expanded, cases.byNode, gaps), [graph, expanded, cases.byNode, gaps]);
    const unavailable = showGaps ? uncovered - graph.sections.filter(section => section.gap).length : 0;
    const highlight = new Set<string>();
    if (hover) {
        highlight.add(hover);
        // Traverse ancestors and descendants separately to exclude sibling branches.
        for (const direction of ["from", "to"] as const) {
            const branch = new Set([hover]);
            for (let level = 0; level < 3; level++) {
                for (const edge of layout.edges) if (branch.has(edge[direction].key)) {
                    const child = edge[direction === "from" ? "to" : "from"].key;
                    branch.add(child);
                    highlight.add(child);
                }
            }
        }
    }
    function expandSections(open: boolean) {
        const next = new Map<string, boolean>();
        graph.roots.forEach(({doc}) => next.set(doc.id, true));
        graph.sections.forEach(({node}) => next.set(node.id, open));
        requirements.forEach(item => next.set(item.id, open));
        next.set("unlinked", open);
        setOverrides(next);
    }
    const scale = zoom / 100;
    const width = columns.testcase.x + columns.testcase.width + 28;
    return <section className="trace-map">
        <div className="trace-tools">
            <div className="trace-stats">
                <strong><ApartmentOutlined/> 全链路追踪拓扑：</strong>
                <span><BookOutlined/> 需求规格 ({documents.length})</span> →
                <span><FileTextOutlined/> 功能章节 ({graph.sections.length})</span> →
                <span><UnorderedListOutlined/> 测试需求 ({requirements.length})</span> →
                <span><ExperimentOutlined/> 测试用例 ({cases.count})</span>
            </div>
            <div className="trace-actions">
                <Tooltip title="显示原始需求规格中尚未直接关联测试需求的章节。">
                    <Checkbox checked={showGaps} onChange={event => setShowGaps(event.target.checked)}>
                        缺少测试需求的章节（{uncovered}）
                    </Checkbox>
                </Tooltip>
                {missing && <Tooltip title="显示尚未关联任何动态测试用例的测试需求。">
                    <Checkbox checked={showMissing} onChange={event => setShowMissing(event.target.checked)}>
                        缺少测试用例的测试需求（{missing.size}）
                    </Checkbox>
                </Tooltip>}
                {unavailable > 0 && <small className="cov-uncovered">{unavailable} 个章节暂不可定位，请查看覆盖分析</small>}
                <Button size="small" icon={<FullscreenOutlined/>} onClick={() => expandSections(true)}>全部展开</Button>
                <Button size="small" icon={<FullscreenExitOutlined/>} onClick={() => expandSections(false)}>收起至章节</Button>
                <div className="trace-zoom">
                    <Button type="text" size="small" aria-label="缩小" disabled={zoom <= 55} icon={<ZoomOutOutlined/>} onClick={() => setZoom(Math.max(55, zoom - 10))}/>
                    <b>{zoom}%</b>
                    <Button type="text" size="small" aria-label="放大" disabled={zoom >= 140} icon={<ZoomInOutlined/>} onClick={() => setZoom(Math.min(140, zoom + 10))}/>
                    <Button type="text" size="small" aria-label="重置缩放" icon={<ReloadOutlined/>} onClick={() => setZoom(100)}/>
                </div>
            </div>
        </div>
        <div className="trace-tip">提示：悬停任意节点高亮整条追踪链路；点击文档、章节或测试需求返回双栏定位；右侧圆钮可展开或折叠子节点。</div>
        <div className="trace-scroll">
            {!layout.boxes.length ? <Empty description="暂无可展示的追踪数据"/> :
            <div style={{width: width * scale, height: layout.height * scale, overflow: "hidden"}}>
                <div className="trace-plane" style={{width, height: layout.height, transform: "scale(" + scale + ")"}}>
                    {Object.values(columns).map(col => <b key={col.x} style={{left: col.x}}>{col.label}</b>)}
                    <svg width={width} height={layout.height} aria-hidden="true">
                        {layout.edges.map(({from, to, secondary}) => {
                            const x = columns[from.tier].x + columns[from.tier].width;
                            const end = columns[to.tier].x;
                            const mid = (x + end) / 2;
                            const active = highlight.has(from.key) && highlight.has(to.key);
                            return <path key={from.key + "/" + to.key} d={`M${x},${from.y} C${mid},${from.y} ${mid},${to.y} ${end},${to.y}`}
                                stroke={to.caseGap && to.tier === "testcase" ? "#f59e0b" : to.gap && to.tier === "requirement" ? (to.gap.status === "partial" ? "#60a5fa" : "#f59e0b") : to.tier === "testcase" ? (active ? "#059669" : "#6ee7b7") : active ? "#2563eb" : secondary ? "#a5b4fc" : "#b8c5d8"}
                                strokeWidth={active ? 2.3 : 1.5} strokeDasharray={secondary ? "5 4" : undefined}
                                opacity={hover && !active ? .15 : 1}/>;
                        })}
                    </svg>
                    {layout.boxes.map(box => {
                        const col = columns[box.tier];
                        const test = box.test;
                        const testBody = test && <>
                            <span><em>{box.badge}</em><CaseBadge item={test} statusOnly/></span>
                            <strong>{box.title}</strong>
                        </>;
                        const open = expanded.has(box.key);
                        const active = highlight.has(box.key);
                        return <div key={box.key} className={"trace-card trace-" + box.tier + (box.caseGap ? " case-gap" : "") + (box.gap ? " cov-" + box.gap.status : "") + (active ? " is-lit" : "")}
                            style={{left: col.x, top: box.y - col.height / 2, width: col.width, height: col.height,
                                opacity: hover && !active ? .3 : 1}}
                            onMouseEnter={() => setHover(box.key)} onMouseLeave={() => setHover(undefined)}>
                            {test ? (navigation && validItemId(test.caseId)
                                ? <button type="button" className="trace-body" title={caseTitle(test)}
                                    onClick={() => navigation.openCase(test.caseId)}>{testBody}</button>
                                : <div className="trace-body" title={caseTitle(test)}>{testBody}</div>)
                                : <button className="trace-body" title={box.gap?.status === "partial" ? box.title + " · " + partialHint : box.title} onClick={() => {setHover(undefined); onOpen(box.location)}}>
                                <span><em>{box.badge}</em>{box.count}</span><strong>{box.title}</strong>
                            </button>}
                            {box.expandable &&
                                <button className="trace-toggle" aria-expanded={open} aria-label={(open ? "收起" : "展开") + box.title}
                                    onClick={() => {setHover(undefined); setOverrides(new Map(overrides).set(box.key, !open))}}>
                                    {open ? <MinusOutlined/> : <PlusOutlined/>}
                                </button>}
                        </div>;
                    })}
                </div>
            </div>}
        </div>
    </section>;
}
