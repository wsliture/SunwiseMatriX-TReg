import {useState} from "react";
import {Button, Checkbox, Input, Popover, Progress, Segmented} from "antd";
import {CloseOutlined, DownOutlined, SearchOutlined} from "@ant-design/icons";
import type {CoverageItem, DocumentNode, ReviewData} from "./api";

export type Filter = "all" | "covered" | "uncovered" | "non_requirement";
export type ChapterStatus = "covered" | "partial" | "uncovered" | "non_requirement";
export type Chapter = CoverageItem & {status: ChapterStatus};
export const symbols = {covered: "✓", partial: "◐", uncovered: "⚠", non_requirement: "⊘"};
export const partialHint = "子章节已覆盖，当前章节无直接关联，仍计入未覆盖统计";
export function statusLabel(item: Chapter) {
    return symbols[item.status] + " " + (item.covered ? "已追溯 " + item.requirementIds.length + " 项需求" :
        item.status === "non_requirement" ? "非需求" : item.status === "partial" ? "未覆盖（子章节已覆盖）" : "未覆盖");
}

export function indexCoverage(data?: Pick<ReviewData, "documents" | "requirementCoverageDetails">) {
    const nodes = new Map(data?.documents.flatMap(doc => doc.nodes.map(node => [node.id, node] as const)));
    const parents = new Set<string>();
    const items = data?.requirementCoverageDetails?.items ?? [];
    for (const item of items) {
        if (!item.covered || !item.sourceNodeId) continue;
        let parent = nodes.get(item.sourceNodeId)?.parentId;
        while (parent && !parents.has(parent)) {
            parents.add(parent);
            parent = nodes.get(parent)?.parentId;
        }
    }
    const byNode = new Map<string, Chapter>();
    for (const item of items) if (item.sourceNodeId && nodes.has(item.sourceNodeId)) {
        byNode.set(item.sourceNodeId, {...item, status: item.covered ? "covered" :
            item.coverageStatus === "non_requirement" ? "non_requirement" : parents.has(item.sourceNodeId) ? "partial" : "uncovered"});
    }
    return byNode;
}

function matches(filter: Filter, search: string, item: CoverageItem | undefined, number: string, title: string) {
    return (filter === "all" || (item && item.coverageStatus === filter)) &&
        (number + " " + title).toLowerCase().includes(search.trim().toLowerCase());
}

export function filterTree(nodes: DocumentNode[], index: Map<string, Chapter>, filter: Filter, search: string) {
    if (filter === "all" && !search.trim()) return nodes;
    const lookup = new Map(nodes.map(node => [node.id, node]));
    const visible = new Set<string>();
    for (const node of nodes) {
        if (!matches(filter, search, index.get(node.id), node.number ?? "", node.title)) continue;
        let current: DocumentNode | undefined = node;
        while (current && !visible.has(current.id)) {
            visible.add(current.id);
            current = current.parentId ? lookup.get(current.parentId) : undefined;
        }
    }
    return nodes.filter(node => visible.has(node.id));
}

export function CoverageFilter({filter, search, setFilter, setSearch, items, directory = false, source = false, placeholder = "搜索章节编号或名称"}: {
    filter: Filter; search: string; setFilter: (value: Filter) => void; setSearch: (value: string) => void;
    items: (Pick<CoverageItem, "covered"> & Partial<Pick<CoverageItem, "coverageStatus">>)[]; directory?: boolean; source?: boolean; placeholder?: string;
}) {
    const covered = items.filter(item => item.covered).length;
    const all = {label: directory ? "全部" : "全部 " + items.length, value: "all"};
    const options = [{label: "未覆盖 " + items.filter(item => !item.covered && item.coverageStatus !== "non_requirement").length, value: "uncovered"},
        {label: "已覆盖 " + covered, value: "covered"}];
    if (source) options.push({label: "非需求 " + items.filter(item => item.coverageStatus === "non_requirement").length, value: "non_requirement"});
    return <div className="coverage-filter">
        <Segmented block size={directory ? "small" : "middle"} value={filter}
            onChange={value => setFilter(value as Filter)} options={directory ? [all, ...options] : [...options, all]}/>
        <Input allowClear prefix={<SearchOutlined/>} placeholder={placeholder} value={search}
            onChange={event => setSearch(event.target.value)}/>
    </div>;
}

export type CoverageOperation = {source_ref: string; classification: "requirement" | "non_requirement"};

export function CoverageButton({data, index, locate, open, setOpen, onClassify, classificationDisabled}: {
    open: boolean; setOpen: (value: boolean) => void;
    data?: ReviewData; index: Map<string, Chapter>; locate: (doc: string, node: string) => void;
    onClassify?: (operations: CoverageOperation[]) => void; classificationDisabled?: boolean;
}) {

    const [filter, setFilter] = useState<Filter>("uncovered");
    const [search, setSearch] = useState("");
    const [selected, setSelected] = useState<string[]>([]);
    const {total, covered, uncovered, nonRequirement, applicable, items} = data?.requirementCoverageDetails ??
        {total: 0, covered: 0, uncovered: 0, nonRequirement: 0, applicable: 0, items: []};
    const changeFilter = (value: Filter) => {setSelected([]); setFilter(value)};
    const changeSearch = (value: string) => {setSelected([]); setSearch(value)};
    const classify = (refs: string[], classification: CoverageOperation["classification"]) => {
        setSelected([]);
        onClassify?.(refs.map(source_ref => ({source_ref, classification})));
    };
    const bulkClassification = filter === "non_requirement" ? "requirement" : filter === "uncovered" ? "non_requirement" : undefined;
    const rate = data?.requirementCoverage ?? 0;
    const groups = new Map<string, CoverageItem[]>();
    if (open) for (const item of items) {
        if (!matches(filter, search, item, item.sectionNumber, item.sectionTitle)) continue;
        const key = item.documentId ?? item.documentName;
        const list = groups.get(key) ?? [];
        list.push(item);
        groups.set(key, list);
    }
    const content = <div className="coverage-panel">
        <header><strong>需求覆盖分析</strong><Button type="text" aria-label="关闭覆盖分析" icon={<CloseOutlined/>} onClick={() => setOpen(false)}/></header>
        {!total ? <p>暂无覆盖数据</p> : <>
            <div>需求覆盖率 <b style={{float: "right", color: "#047857"}}>{rate}%{!applicable && " · 无适用需求"}</b></div>
            <Progress percent={rate} showInfo={false} strokeColor="#059669"/>
            <div className="coverage-totals source-coverage-totals"><span>统计章节<b>{total}</b></span><span>已覆盖<b>{covered}</b></span><span>未覆盖<b>{uncovered}</b></span><span>非需求<b>{nonRequirement}</b></span></div>
            <CoverageFilter source {...{items, filter, search}} setFilter={changeFilter} setSearch={changeSearch}/>
            {onClassify && bulkClassification && <div className="coverage-bulk">
                <Checkbox disabled={classificationDisabled || !groups.size} checked={selected.length > 0 && selected.length === [...groups.values()].flat().length}
                    onChange={event => setSelected(event.target.checked ? [...groups.values()].flat().map(item => item.sourceRef) : [])}>全选当前列表</Checkbox>
                <Button size="small" disabled={classificationDisabled || !selected.length} onClick={() => classify(selected, bulkClassification)}>
                    {bulkClassification === "requirement" ? "批量确认为需求项" : "批量设为非需求"}{selected.length > 0 && ` (${selected.length})`}
                </Button>
            </div>}
            <div className="coverage-list" key={filter + search}>
                {!groups.size && <p>{filter === "uncovered" && !uncovered ? "当前无未覆盖需求" : "暂无匹配章节"}</p>}
                {Array.from(groups, ([key, rows]) => <details open key={key}>
                    <summary>{rows[0].documentName}</summary>
                    {rows.map(item => {
                        const {sourceNodeId, documentId} = item;
                        const chapter = sourceNodeId && index.get(sourceNodeId);
                        const status = chapter ? chapter.status : item.coverageStatus;
                        return <div className="coverage-list-row" key={item.sourceRef}>
                            {onClassify && bulkClassification && <Checkbox aria-label={item.sectionNumber + " " + item.sectionTitle} disabled={classificationDisabled}
                                checked={selected.includes(item.sourceRef)} onChange={e => setSelected(current => e.target.checked ? [...current, item.sourceRef] : current.filter(ref => ref !== item.sourceRef))}/>}
                            <button disabled={!chapter || !documentId}
                            title={status === "partial" ? partialHint : undefined}
                            onClick={() => {
                                if (sourceNodeId && documentId) {setOpen(false); locate(documentId, sourceNodeId)}
                            }}>
                            <b className={"cov-" + status}>{symbols[status]}</b>
                            <span>{item.sectionNumber}　{item.sectionTitle}</span>
                            <small>{chapter && documentId ? "定位 ↗" : "暂不可定位"}</small>
                        </button>
                            {onClassify && !item.covered && <Button className="coverage-classify" type="link" size="small" disabled={classificationDisabled}
                                onClick={() => classify([item.sourceRef], item.coverageStatus === "non_requirement" ? "requirement" : "non_requirement")}>
                                {item.coverageStatus === "non_requirement" ? "确认为需求项" : "设为非需求"}
                            </Button>}
                        </div>;
                    })}
                </details>)}
            </div>
            <small>ⓘ 覆盖率 = 已覆盖 / (已覆盖 + 未覆盖)，非需求不计入统计分母</small>
        </>}
    </div>;
    return <Popover trigger="click" placement="bottomRight" open={open} content={content}
        onOpenChange={next => {if (next) {setSearch(""); changeFilter(uncovered ? "uncovered" : "non_requirement")} setOpen(next)}}>
        <button className="workbench-coverage" aria-expanded={open}>
            <Progress type="circle" size={16} strokeWidth={16} percent={rate} showInfo={false} strokeColor="#059669"/>
            <span>需求覆盖率<b className="workbench-green">{total || (data && !data.requirementCoverageDetails) ? rate + "%" : "—"}{total > 0 && <span className="coverage-fraction">（{covered}/{applicable}）</span>}</b></span>
            <DownOutlined rotate={open ? 180 : 0}/>
        </button>
    </Popover>;
}
