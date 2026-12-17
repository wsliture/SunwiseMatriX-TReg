import {useState} from "react";
import {Button, Popover, Progress, Spin, Tree} from "antd";
import {CloseOutlined, DownOutlined} from "@ant-design/icons";
import {CoverageFilter, type Filter} from "./Coverage";
import {CaseBadge, type DynamicCase, type indexCases} from "./DynamicCases";
import type {RequirementNode} from "./api";

const other = "other-requirements";
type Entry = {node: RequirementNode; covered: boolean; tests: DynamicCase[]; search: string; group: string};
type Counts = {covered: number; total: number};
type Analysis = ReturnType<typeof analyzeCases>;
type Locate = (id: string) => void;

export function analyzeCases(nodes: RequirementNode[], requirements: RequirementNode[], cases: ReturnType<typeof indexCases>) {
    const sections = nodes.filter(n => n.nodeType !== "requirement");
    const lookup = new Map(sections.map(n => [n.id, n]));
    const counts = new Map<string, Counts>();
    const byNode = new Map<string, DynamicCase[]>();
    const missing = new Set<string>();
    const items = requirements.map(node => {
        const tests = cases.byNode.get(node.id) ?? [];
        byNode.set(node.id, tests);
        const covered = tests.length > 0;
        if (!covered) missing.add(node.id);
        const group = node.parentId && lookup.has(node.parentId) ? node.parentId : other;
        const seen = new Set<string>();
        let key: string | undefined = group;
        while (key && !seen.has(key)) {
            seen.add(key);
            const count = counts.get(key) ?? {covered: 0, total: 0};
            count.total++;
            if (covered) count.covered++;
            counts.set(key, count);
            key = lookup.get(key)?.parentId ?? undefined;
        }
        const search = [node.businessId, node.title, JSON.stringify(node.content)].join(" ").toLowerCase();
        return {node, tests, covered, group, search};
    });
    const total = items.length, covered = total - missing.size;
    return {items, total, covered, missing, counts, byNode, sections, lookup, unmatched: cases.unmatched,
        rate: total ? Math.round(10000 * covered / total) / 100 : 0};
}

export function caseGroups(items: Entry[], filter: Filter, search: string) {
    const groups = new Map<string, Entry[]>();
    const query = search.trim().toLowerCase();
    for (const item of items) {
        if (filter !== "all" && item.covered !== (filter === "covered")) continue;
        if (!item.search.includes(query)) continue;
        const rows = groups.get(item.group) ?? [];
        rows.push(item);
        groups.set(item.group, rows);
    }
    return groups;
}

function title(node?: RequirementNode) {
    return node ? [node.number, node.title].filter(Boolean).join(" ") : "其他测试需求";
}

function Ratio({count}: {count?: Counts}) {
    if (!count) return null;
    const color = !count.covered ? "uncovered" : count.covered === count.total ? "covered" : "partial";
    return <b className={"case-ratio cov-" + color}>{count.covered}/{count.total}</b>;
}

function EntryRow({item, locate}: {item: Entry; locate: Locate}) {
    const [more, setMore] = useState(false);
    const {node, tests, covered} = item;
    return <div className="case-entry">
        <button onClick={() => locate(node.id)} title={node.title}>
            <b className={covered ? "cov-covered" : "cov-uncovered"}>{covered ? "✓" : "⚠"}</b>
            <span><strong>{node.businessId}</strong><span>{node.title}</span></span>
            {covered && <em>{tests.length} 个用例</em>}<small>定位 ↗</small>
        </button>
        {covered && <div className="case-entry-links">
            {(more ? tests : tests.slice(0, 3)).map(test => <CaseBadge key={test.caseId} item={test}/>)}
            {tests.length > 3 && <Button size="small" type="link" onClick={() => setMore(!more)}>
                {more ? "收起" : "+" + (tests.length - 3)}
            </Button>}
        </div>}
    </div>;
}

const placeholder = "搜索测试需求编号或内容";
export function CaseCoverageButton({analysis, loading, open, setOpen, locate}: {
    analysis?: Analysis; loading: boolean; open: boolean; setOpen: (open: boolean) => void; locate: Locate;
}) {
    const [filter, setFilter] = useState<Filter>("uncovered");
    const [search, setSearch] = useState("");
    const {items, total, covered, rate} = analysis ?? {items: [], total: 0, covered: 0, rate: 0};
    const groups = caseGroups(open ? items : [], filter, search);
    const content = <div className="coverage-panel">
        <header><strong>用例覆盖分析</strong><Button type="text" aria-label="关闭用例覆盖分析"
            icon={<CloseOutlined/>} onClick={() => setOpen(false)}/></header>
        {!analysis || !total ? <p>暂无覆盖数据</p> : <>
            <div>用例覆盖率 <b style={{float: "right", color: "#047857"}}>{rate}%</b></div>
            <Progress percent={rate} showInfo={false} strokeColor="#059669"/>
            <div className="coverage-totals"><span>测试需求<b>{total}</b></span><span>已覆盖<b>{covered}</b></span>
                <span>未覆盖<b>{total - covered}</b></span></div>
            <CoverageFilter {...{items, filter, search, setFilter, setSearch, placeholder}}/>
            <div className="coverage-list" key={JSON.stringify([filter, search])}>
                {!groups.size && <p>{filter === "uncovered" && covered === total ? "全部测试需求已覆盖" : "暂无匹配需求"}</p>}
                {Array.from(groups, ([id, rows]) => <details key={id} open>
                    <summary>{title(analysis.lookup.get(id))}<Ratio count={analysis.counts.get(id)}/></summary>
                    {rows.map(item => <EntryRow key={item.node.id} item={item} locate={key => {setOpen(false); locate(key)}}/>)}
                </details>)}
            </div>
            <small>ⓘ 按测试需求与动态测试用例的直接追溯关系统计，用例执行结果不影响覆盖率。</small>
        </>}
        {!!analysis?.unmatched.length && <p className="cov-uncovered">有 {analysis.unmatched.length} 个外部需求编号未匹配当前文档，已排除。</p>}
    </div>;
    return <Popover trigger="click" placement="bottomRight" content={content} open={!!analysis && open}
        onOpenChange={next => {if (next) {setSearch(""); setFilter("uncovered")} setOpen(next)}}>
        <button className="workbench-coverage" disabled={!analysis} aria-expanded={!!analysis && open}>
            {loading ? <Spin size="small"/> : <Progress type="circle" size={16} strokeWidth={16} percent={rate} showInfo={false} strokeColor="#059669"/>}
            <span>用例覆盖率<b className="workbench-green">{total ? rate + "%" : "—"}
                {!!total && <span className="coverage-fraction">（{covered}/{total}）</span>}</b></span>
            <DownOutlined rotate={open ? 180 : 0}/>
        </button>
    </Popover>;
}

type Branch = {key: string; title: React.ReactNode; children: Branch[]};
export function CaseDirectory({analysis, active, locate}: {analysis: Analysis; active?: string; locate: Locate}) {
    const [filter, setFilter] = useState<Filter>("all");
    const [search, setSearch] = useState("");
    const {items, sections, counts} = analysis;
    const groups = caseGroups(items, filter, search);
    const filtering = filter !== "all" || !!search.trim();
    const branches = new Map<string, Branch>();
    const roots: Branch[] = [];
    for (const node of sections) branches.set(node.id, {key: node.id, children: [],
        title: <span>{title(node)}<Ratio count={counts.get(node.id)}/></span>});
    for (const node of sections) {
        const parent = node.parentId ? branches.get(node.parentId) : undefined;
        (parent?.children ?? roots).push(branches.get(node.id)!);
    }
    const expanded = sections.filter(node => branches.get(node.id)?.children.length).map(node => node.id);
    for (const [id, rows] of groups) {
        const branch = branches.get(id) ?? {key: other, title: title(), children: [] as Branch[]};
        if (id === other) roots.push(branch);
        for (const {node, tests, covered} of rows) branch.children.push({key: node.id, children: [],
            title: <span title={node.title} className={covered ? "cov-covered" : "cov-uncovered"}>
                {covered ? "✓" : "⚠"} {node.businessId}{covered && " · " + tests.length}</span>});
    }
    function prune(nodes: Branch[]): Branch[] {
        return nodes.filter(node => {
            if (analysis.byNode.has(node.key)) return true;
            node.children = prune(node.children);
            return node.children.length > 0;
        });
    }
    const tree = filtering ? prune(roots) : roots;
    return <>
        <CoverageFilter directory {...{items, filter, search, setFilter, setSearch, placeholder}}/>
        {!tree.length && <p>暂无匹配需求</p>}
        <Tree blockNode showLine treeData={tree} key={JSON.stringify([filter, search])}
            defaultExpandAll={filtering} defaultExpandedKeys={filtering ? undefined : expanded}
            selectedKeys={active ? [active] : []} onSelect={(_, info) => {
                if (info.node.key !== other) locate(String(info.node.key));
            }}/>
    </>;
}
