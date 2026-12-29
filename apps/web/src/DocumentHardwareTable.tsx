import {useState, type ReactNode} from "react";
import {Alert, Button, Input, Modal, Select, Space} from "antd";
import type {DocumentTableCell, DocumentTableChange, DocumentTableDraft, Phase2Block, Phase2TableOperation, SourceTableOption} from "./api";

export function documentChanges(key: string, operations?: Phase2TableOperation[]): DocumentTableChange[] {
    const value = operations?.find(op => op.draft_key === "document-tables-" + key)?.initial_value as DocumentTableDraft | undefined;
    return value?.documentChanges || [];
}

// Visible cells are placed around previously occupied row spans, not around array indexes.
function positions(cells: DocumentTableCell[][]) {
    const occupied = new Set<string>();
    const entries: {row: number; column: number; cell: DocumentTableCell}[] = [];
    let width = 0;
    cells.forEach((row, y) => {
        let x = 0;
        row.forEach(cell => {
            while (occupied.has(y + ":" + x)) x++;
            entries.push({row:y, column:x, cell});
            for (let dy = 0; dy < (cell.rowSpan || 1); dy++) for (let dx = 0; dx < (cell.colSpan || 1); dx++)
                occupied.add((y+dy) + ":" + (x+dx));
            x += cell.colSpan || 1;
            width = Math.max(width, x);
        });
    });
    return {entries, width};
}

export function resizeDocumentTable(cells: DocumentTableCell[][], axis: "row" | "column", index: number, add: boolean) {
    const {entries, width} = positions(cells);
    const size = axis === "row" ? cells.length : width;
    if (!add && size <= 1 || index < 0 || index > size || !add && index === size) return cells;
    const height = cells.length + (axis === "row" ? add ? 1 : -1 : 0);
    const columns = width + (axis === "column" ? add ? 1 : -1 : 0);
    const spanKey = axis === "row" ? "rowSpan" : "colSpan";
    const grid = Array.from({length:height}, () => Array<DocumentTableCell | null | undefined>(columns));
    for (const item of entries) {
        const cell = {...item.cell};
        let coordinate = item[axis], span = cell[spanKey] || 1;
        if (add) {
            if (coordinate >= index) coordinate++;
            else if (coordinate+span > index) span++;
        } else {
            if (coordinate > index) coordinate--;
            else if (coordinate+span > index) {
                if (span === 1) continue;
                span--;
            }
        }
        cell[spanKey] = span;
        const y = axis === "row" ? coordinate : item.row, x = axis === "column" ? coordinate : item.column;
        grid[y][x] = cell;
        for (let dy = 0; dy < (cell.rowSpan || 1); dy++) for (let dx = 0; dx < (cell.colSpan || 1); dx++)
            if (dy || dx) grid[y+dy][x+dx] = null;
    }
    return grid.map(row => Array.from(row, cell => cell === undefined ? {text:""} : cell).filter((cell): cell is DocumentTableCell => cell !== null));
}

function Grid({cells, onChange}: {cells: DocumentTableCell[][]; onChange?: (cells: DocumentTableCell[][]) => void}) {
    return <div className="phase2-document-grid"><table><tbody>{cells.map((row, y) =>
        <tr key={y}>{row.map((cell, x) => <td key={x} rowSpan={cell.rowSpan} colSpan={cell.colSpan}>
            {onChange ? <Input.TextArea aria-label={`第 ${y+1} 行单元格 ${x+1}`} autoSize={{minRows:1, maxRows:6}} value={cell.text}
                onChange={event => onChange(cells.map((line, i) => i === y ? line.map((entry, j) => j === x ? {...entry,text:event.target.value} : entry) : line))}/>
                : cell.text}
        </td>)}</tr>)}</tbody></table></div>;
}

export function DocumentHardwareTable({block, operations, submit, sources, children, selectedIds = []}: {
    block: Phase2Block; operations?: Phase2TableOperation[]; submit: (operation: Phase2TableOperation) => void;
    sources?: SourceTableOption[]; children: ReactNode; selectedIds?: string[];
}) {
    const meta = block.documentTable!;
    const changes = documentChanges(meta.key, operations), current = changes.find(change => change.index === meta.index);
    const [mode, setMode] = useState<"edit" | "link">();
    const [title, setTitle] = useState("");
    const [cells, setCells] = useState<DocumentTableCell[][]>([]);
    const [sourceId, setSourceId] = useState<string>();
    const [row, setRow] = useState(0), [column, setColumn] = useState(0);
    const source = sources?.find(option => option.table_id === sourceId);
    const linked = current?.action === "link" ? sources?.find(option => option.table_id === current.source_id) : undefined;
    const width = positions(cells).width;
    const update = (change?: DocumentTableChange) => {
        const next = [...changes.filter(item => item.index !== meta.index), ...(change ? [change] : [])];
        submit({container_key:meta.key, operation:"set_document_tables", draft_key:"document-tables-"+meta.key,
            initial_value:next.length ? {documentChanges:next} : undefined});
    };
    const openEdit = () => {
        setTitle(current?.action === "edit" ? current.title : meta.title);
        setCells(current?.action === "edit" ? current.cells : block.cells || []);
        setRow(0); setColumn(0); setMode("edit");
    };
    return <div className="phase2-edit-owned-table">
        <div className="phase2-document-table-toolbar">
            <span className="phase2-table-origin">{current?.action === "delete" ? "待删除" : current?.action === "link" ? "待关联原文" : current?.action === "edit" ? "文档已有表格 · 已修改" : "文档已有表格"}</span>
            <Space wrap size={6}>
                {(!current || current.action === "edit") && <>
                    <Button size="small" onClick={openEdit}>编辑表格</Button>
                    <Button size="small" disabled={!sources?.length} onClick={() => {setSourceId(undefined); setMode("link")}}>关联原文表格</Button>
                    <Button size="small" danger onClick={() => update({index:meta.index,action:"delete"})}>删除</Button>
                </>}
                {current && <Button size="small" onClick={() => update()}>撤销修改</Button>}
            </Space>
        </div>
        {current?.action === "delete" ? <Alert type="warning" message={`${meta.title} 将在保存后删除`}/>
            : current?.action === "link" ? <><Alert type="info" message={`将替换为原文引用：${linked?.title || current.source_id}`}
                description={linked ? `${linked.document_name} / ${linked.section_number} ${linked.section_title}` : undefined}/>
                {linked && <div className="phase2-document-grid" dangerouslySetInnerHTML={{__html:linked.table_html}}/>}</>
            : current?.action === "edit" ? <><div className="phase2-document-table-caption">{current.title}</div><Grid cells={current.cells}/></> : children}
        {mode === "edit" && <Modal open title={`编辑表格 · ${meta.title}`} width={1000} okText="应用修改" cancelText="取消"
            okButtonProps={{disabled:!title.trim() || !width}} onCancel={() => setMode(undefined)}
            onOk={() => {update({index:meta.index,action:"edit",title,cells}); setMode(undefined)}}>
            <label>表格名称<Input value={title} onChange={event => setTitle(event.target.value)}/></label>
            <div className="phase2-document-table-toolbar">
                <Space wrap>
                    <Select aria-label="选择行" value={Math.min(row,cells.length-1)} onChange={setRow} options={cells.map((_,i) => ({value:i,label:`第 ${i+1} 行`}))}/>
                    <Button onClick={() => setCells(resizeDocumentTable(cells,"row",Math.min(row,cells.length-1)+1,true))}>插入下方行</Button>
                    <Button danger disabled={cells.length<=1} onClick={() => setCells(resizeDocumentTable(cells,"row",Math.min(row,cells.length-1),false))}>删除行</Button>
                </Space>
                <Space wrap>
                    <Select aria-label="选择列" value={Math.min(column,width-1)} onChange={setColumn} options={Array.from({length:width},(_,i) => ({value:i,label:`第 ${i+1} 列`}))}/>
                    <Button onClick={() => setCells(resizeDocumentTable(cells,"column",Math.min(column,width-1)+1,true))}>插入右侧列</Button>
                    <Button danger disabled={width<=1} onClick={() => setCells(resizeDocumentTable(cells,"column",Math.min(column,width-1),false))}>删除列</Button>
                </Space>
            </div>
            <Grid cells={cells} onChange={setCells}/>
        </Modal>}
        {mode === "link" && <Modal open title="关联原文表格" width={900} okText="确认替换" cancelText="取消"
            okButtonProps={{disabled:!source}} onCancel={() => setMode(undefined)}
            onOk={() => {if (source) {update({index:meta.index,action:"link",source_id:source.table_id}); setMode(undefined)}}}>
            <Alert type="warning" showIcon message="确认关联后，当前文档表格将被原文表格替换；保存前可撤销。"/>
            <Select showSearch optionFilterProp="label" value={sourceId} onChange={setSourceId} placeholder="搜索原文文档、章节或表名"
                style={{width:"100%",margin:"12px 0"}} options={sources?.map(option => ({value:option.table_id,label:`${option.document_name} / ${option.section_number} ${option.section_title} / ${option.title}`}))}/>
            {source && <>{selectedIds.includes(source.table_id) && <Alert type="info" message="该原文表格已被本区块引用，替换后仅保留一张。"/>}
                <div className="phase2-document-grid" dangerouslySetInnerHTML={{__html:source.table_html}}/></>}
        </Modal>}
    </div>;
}
