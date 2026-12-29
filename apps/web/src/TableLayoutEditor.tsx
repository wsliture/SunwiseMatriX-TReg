import {Fragment, useState, type ReactNode} from "react";
import {Button, Input, InputNumber, Modal, Popconfirm, Space} from "antd";
import {DeleteOutlined, PlusOutlined} from "@ant-design/icons";
import type {DraftTable, Phase2Block, Phase2TableOperation, TableLayout} from "./api";

type Group = NonNullable<Phase2Block["tableGroup"]>;
type Slot = {value: TableLayout[number]; number: string; block?: Phase2Block; repeated: boolean; shared: boolean};

export function projectTables(blocks: Phase2Block[], operations: Phase2TableOperation[]) {
    const tables = new Map<string, Phase2Block>();
    const layouts = new Map<string, TableLayout>();
    const counts = new Map<string, number>();
    const numbers = new Map<string, string>();
    const groups = new Map<string, Slot[]>();
    const sequences = new Map<string, number>();
    const changed = new Set<string>();
    const key = (prefix: string, id: string) => JSON.stringify([prefix, id]);
    for (const op of operations) {
        if (op.operation === "set_tables" && Array.isArray(op.initial_value)) layouts.set(op.container_key, op.initial_value);
    }
    for (const block of blocks) {
        const {localTable, tableGroup: group} = block;
        if (localTable) tables.set(key(localTable.prefix, localTable.id), block);
        if (!group) continue;
        if (layouts.has(group.key)) changed.add(group.prefix);
        for (const value of layouts.get(group.key) ?? group.refs) {
            if (typeof value !== "string") continue;
            const id = key(group.prefix, value);
            counts.set(id, (counts.get(id) || 0) + 1);
        }
    }
    for (const {tableGroup: group} of blocks) {
        if (!group) continue;
        const prefix = group.prefix;
        const slots = (layouts.get(group.key) ?? group.refs).map(value => {
            const id = key(prefix, typeof value === "string" ? value : value.id);
            const repeated = numbers.has(id);
            if (!repeated) {
                const n = (sequences.get(prefix) || 0) + 1;
                sequences.set(prefix, n);
                numbers.set(id, `表${prefix}-${n}`);
            }
            return {value, number: numbers.get(id)!, repeated, shared: (counts.get(id) || 0) > 1, block: tables.get(id)};
        });
        groups.set(group.key, slots);
    }
    return {groups, changed, sequences, memoryCount: sequences.get("2") || 0};
}

function NewTable({table, number, update}: {table: DraftTable; number: string; update: (value: DraftTable) => void}) {
    const {columns, rows} = table;
    return <div className="phase2-table-wrap">
        <div className="phase2-table-caption">{number} <Input style={{width:"65%"}} aria-label="表名" value={table.title}
            onChange={e => update({...table, title: e.target.value})}/></div>
        <table className="phase2-table"><thead><tr>{columns.map((name, c) => <th key={c}>
            <Input aria-label={`列名${c+1}`} value={name} onChange={e => update({...table, columns: columns.map((v,i) => i === c ? e.target.value : v)})}
                suffix={<Button type="text" size="small" danger aria-label="删除列" disabled={columns.length === 1} icon={<DeleteOutlined/>}
                    onClick={() => update({...table, columns: columns.filter((_,i) => i !== c), rows: rows.map(row => row.filter((_,i) => i !== c))})}/>}/>
        </th>)}<th><Button size="small" onClick={() => {
            let n = columns.length + 1;
            while (columns.includes("列" + n)) n++;
            update({...table, columns: [...columns, "列" + n], rows: rows.map(row => [...row, ""])});
        }}>新增列</Button></th></tr></thead>
        <tbody>{rows.map((row,r) => <tr key={r}>{row.map((cell,c) => <td key={c}>
            <Input.TextArea autoSize value={cell} aria-label={`第${r+1}行第${c+1}列`} onChange={e => update({...table,
                rows: rows.map((v,i) => i === r ? row.map((x,j) => j === c ? e.target.value : x) : v)})}/>
        </td>)}<td><Button size="small" danger aria-label="删除行" icon={<DeleteOutlined/>} disabled={rows.length === 1}
            onClick={() => update({...table, rows: rows.filter((_,i) => i !== r)})}/></td></tr>)}</tbody></table>
        <Button size="small" icon={<PlusOutlined/>} onClick={() => update({...table, rows: [...rows, columns.map(() => "")]})}>新增行</Button>
    </div>
}

export function TableLayoutEditor({group, slots, render, submit, discard, owner}: {
    group: Group; slots: Slot[]; render: (block: Phase2Block) => ReactNode;
    submit: (op: Phase2TableOperation) => void; discard: (block: Phase2Block) => void;
    owner?: string;
}) {
    function save(next: TableLayout) {
        const unchanged = next.length === group.refs.length && next.every((v,i) => v === group.refs[i]);
        submit({container_key: group.key, operation: "set_tables", draft_key: "layout-" + group.key,
            initial_value: unchanged ? undefined : next});
    }
    return <TableSlots slots={slots} save={save} render={render} discard={discard} owner={owner} addLabel={owner ? "为此 TR 新增表格" : undefined}/>;
}

export function PendingTables({tables, prefix, offset, onChange, owner, addLabel, hardware}: {
    tables: DraftTable[]; prefix?: string; offset: number; onChange: (tables: DraftTable[]) => void;
    owner?: string; addLabel?: string; hardware?: boolean;
}) {
    const slots = tables.map((value, i) => ({value, number: prefix ? `表${prefix}-${offset+i+1}` : "待编号",
        shared: false, repeated: false}));
    return <TableSlots slots={slots} save={next => onChange(next.filter(value => typeof value !== "string"))} owner={owner} addLabel={addLabel} hardware={hardware}/>;
}

function TableSlots({slots, save, render, discard, owner, addLabel = "新增表格", hardware}: {
    slots: Slot[]; save: (next: TableLayout) => void;
    render?: (block: Phase2Block) => ReactNode; discard?: (block: Phase2Block) => void;
    owner?: string; addLabel?: string; hardware?: boolean;
}) {
    const [dialog, setDialog] = useState<{at: number; title: string; rows: number; cols: number}>();
    const layout = slots.map(slot => slot.value);
    const insert = (at: number) => <Button size="small" icon={<PlusOutlined/>}
        onClick={() => setDialog({at, title: "", rows: 3, cols: 4})}>{addLabel}</Button>;
    return <div className={owner ? "phase2-owned-tables" : undefined}>
        {owner && !hardware && <div className="phase2-owned-tables-heading">关联表格 · {slots.length} 张</div>}
        {owner && !hardware && !slots.length && <div className="phase2-edit-empty">暂无关联表格</div>}
        {slots.map(({value, block, number, repeated, shared}, index) => {
            const title = typeof value === "string" ? block?.captionParts?.[1]?.text || value : value.title;
            return <Fragment key={typeof value === "string" ? value : value.id}>
                <Space style={{display:"flex", justifyContent:"space-between", marginBlock:8}}>
                    {insert(index)}
                    <Popconfirm title={shared ? `仅解除当前需求与「${title}」的关联？` : `删除整张表「${title}」？`}
                        okText="确认" cancelText="取消" onConfirm={() => {
                            if (block && !shared) discard?.(block);
                            save(layout.filter((_,i) => i !== index));
                        }}>
                        <Button size="small" danger icon={<DeleteOutlined/>}>{shared ? "解除关联" : "删除表格"}</Button>
                    </Popconfirm>
                </Space>
                {hardware && <div className="phase2-table-origin">自建表格</div>}
                {typeof value !== "string" ? <NewTable table={value} number={number}
                    update={table => save(layout.map((v,i) => i === index ? table : v))}/>
                    : repeated ? <p>关联{number} {title}</p>
                    : block && render ? render({...block, captionParts: [{text: number + " "}, ...(block.captionParts || []).slice(1)]})
                    : <p>表格无法展示，请检查引用 {value}</p>}
            </Fragment>
        })}
        <div className={owner ? "phase2-owned-table-footer" : undefined}>{insert(slots.length)}</div>
        {dialog && <Modal open title={addLabel} okText="确认新增" cancelText="取消" onCancel={() => setDialog(undefined)}
            okButtonProps={{disabled: !dialog.title.trim() || dialog.rows < 1 || dialog.cols < 1 || dialog.rows * dialog.cols > 10000}}
            onOk={() => {
                const columns = Array.from({length: dialog.cols}, (_,i) => "列" + (i+1));
                layout.splice(dialog.at, 0, {id: "new-" + Date.now(), title: dialog.title.trim(), columns,
                    rows: Array.from({length: dialog.rows}, () => columns.map(() => ""))});
                save(layout);
                setDialog(undefined);
            }}>
            <Space direction="vertical" style={{width:"100%"}}>
                {owner && <div className="phase2-edit-owner">所属：{owner}</div>}
                <label>表格名称<Input autoFocus value={dialog.title} placeholder="无需填写表号" onChange={e => setDialog({...dialog, title: e.target.value})}/></label>
                <Space>{(["rows","cols"] as const).map(field => <label key={field}>{field === "rows" ? "数据行数 " : "列数 "}
                    <InputNumber min={1} precision={0} value={dialog[field]} onChange={v => setDialog({...dialog, [field]: v ?? 0})}/></label>)}</Space>
                {dialog.rows * dialog.cols > 10000 && <div role="alert">一次最多创建 10000 个单元格</div>}
            </Space>
        </Modal>}
    </div>
}
