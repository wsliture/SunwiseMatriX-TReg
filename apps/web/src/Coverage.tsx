import {useState} from "react";
import {Button, Input, Popover, Progress, Segmented} from "antd";
import {CloseOutlined, DownOutlined, SearchOutlined} from "@ant-design/icons";
import type {CoverageItem, DocumentNode, ReviewData} from "./api";

export type Filter = "all" | "covered" | "uncovered";
export type ChapterStatus = "covered" | "partial" | "uncovered";
export type Chapter = CoverageItem & {status: ChapterStatus};
export const symbols = {covered: "✓", partial: "◐", uncovered: "⚠"};
export const partialHint = "子章节已覆盖，当前章节无直接关联，仍计入未覆盖统计";
export function statusLabel(item: Chapter) {
    return symbols[item.status] + " " + (item.covered ? "已追溯 " + item.requirementIds.length + " 项需求" :
        item.status === "partial" ? "子章节已覆盖" : "未覆盖");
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
            parents.has(item.sourceNodeId) ? "partial" : "uncovered"});
    }
    return byNode;
}

function matches(filter: Filter, search: string, item: CoverageItem | undefined, number: string, title: string) {
    return (filter === "all" || (item && item.covered === (filter === "covered"))) &&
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

export function CoverageFilter({filter, search, setFilter, setSearch, items, directory = false, placeholder = "搜索章节编号或名称"}: {
    filter: Filter; search: string; setFilter: (value: Filter) => void; setSearch: (value: string) => void;
    items: {covered: boolean}[]; directory?: boolean; placeholder?: string;
}) {
    const covered = items.filter(item => item.covered).length;
    const all = {label: directory ? "全部" : "全部 " + items.length, value: "all"};
    const options = [{label: "未覆盖 " + (items.length - covered), value: "uncovered"},
        {label: "已覆盖 " + covered, value: "covered"}];
    return <div className="coverage-filter">
        <Segmented block size={directory ? "small" : "middle"} value={filter}
            onChange={value => setFilter(value as Filter)} options={directory ? [all, ...options] : [...options, all]}/>
        <Input allowClear prefix={<SearchOutlined/>} placeholder={placeholder} value={search}
            onChange={event => setSearch(event.target.value)}/>
    </div>;
}

export function CoverageButton({data, index, locate, open, setOpen}: {
    open: boolean; setOpen: (value: boolean) => void;
    data?: ReviewData; index: Map<string, Chapter>; locate: (doc: string, node: string) => void;
}) {

    const [filter, setFilter] = useState<Filter>("uncovered");
    const [search, setSearch] = useState("");
    const {total, covered, uncovered, items} = data?.requirementCoverageDetails ??
        {total: 0, covered: 0, uncovered: 0, items: []};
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
            <div>需求覆盖率 <b style={{float: "right", color: "#047857"}}>{rate}%</b></div>
            <Progress percent={rate} showInfo={false} strokeColor="#059669"/>
            <div className="coverage-totals"><span>统计章节<b>{total}</b></span><span>已覆盖<b>{covered}</b></span><span>未覆盖<b>{uncovered}</b></span></div>
            <CoverageFilter {...{items, filter, search, setFilter, setSearch}}/>
            <div className="coverage-list" key={filter + search}>
                {!groups.size && <p>{filter === "uncovered" && !uncovered ? "全部章节已覆盖" : "暂无匹配章节"}</p>}
                {Array.from(groups, ([key, rows]) => <details open key={key}>
                    <summary>{rows[0].documentName}</summary>
                    {rows.map(item => {
                        const {sourceNodeId, documentId} = item;
                        const chapter = sourceNodeId && index.get(sourceNodeId);
                        const status = chapter ? chapter.status : item.covered ? "covered" : "uncovered";
                        return <button key={item.sourceRef} disabled={!chapter || !documentId}
                            title={status === "partial" ? partialHint : undefined}
                            onClick={() => {
                                if (sourceNodeId && documentId) {setOpen(false); locate(documentId, sourceNodeId)}
                            }}>
                            <b className={"cov-" + status}>{symbols[status]}</b>
                            <span>{item.sectionNumber}　{item.sectionTitle}</span>
                            <small>{chapter && documentId ? "定位 ↗" : "暂不可定位"}</small>
                        </button>;
                    })}
                </details>)}
            </div>
            <small>ⓘ 按原始需求章节与测试需求的直接追溯关系统计</small>
        </>}
    </div>;
    return <Popover trigger="click" placement="bottomRight" open={open} content={content}
        onOpenChange={next => {if (next) {setSearch(""); setFilter("uncovered")} setOpen(next)}}>
        <button className="workbench-coverage" aria-expanded={open}>
            <Progress type="circle" size={16} strokeWidth={16} percent={rate} showInfo={false} strokeColor="#059669"/>
            <span>需求覆盖率<b className="workbench-green">{total || (data && !data.requirementCoverageDetails) ? rate + "%" : "—"}{total > 0 && <span className="coverage-fraction">（{covered}/{total}）</span>}</b></span>
            <DownOutlined rotate={open ? 180 : 0}/>
        </button>
    </Popover>;
}
