import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {Phase2DocumentRenderer, hardwareSectionCounts} from "../src/Phase2DocumentRenderer";
import type {Phase2Block, Phase2Chapter, Phase2EditBinding, Phase2TableOperation} from "../src/api";
import {resizeDocumentTable} from "../src/DocumentHardwareTable";

const section = {key:"output", role:"输出流" as const, context:"3.1.1.1 遥测"};
const binding: Phase2EditBinding = {edit_key:"selection", node_id:"node", kind:"table_selection", value:["T1"]};
const custom = {id:"CUSTOM-1",title:"自建表",columns:["A"],rows:[["B"]]};
const hardware: Phase2Block[] = [
    {type:"paragraph", text:"输出流说明",hardwareSection: section},
    {type:"table_selector",selectionRole:"输出流",selectionBinding:binding,documentTableCount:1,hardwareSection:section},
    {type:"table",caption:"导入表",columns:["字段"],rows:[["值"]],hardwareSection:section,hardwareTableOrigin:"document"},
    {type:"table",caption:"原文表",columns:["字段"],rows:[["值"]],hardwareSection:section,hardwareTableOrigin:"source",selectionEditKey:"selection"},
    {type:"table",caption:"自建表",columns:["A"],rows:[["B"]],hardwareSection:section,hardwareTableOrigin:"custom",hardwareCustom:true},
    {type:"hardware_tables",hardwareSection:section,hardwareTables:{key:"output",tables:[custom]}}
];
const render = (blocks: Phase2Block[], editing: boolean, drafts?: Record<string,unknown>, tableOperations?: Phase2TableOperation[]) => {
    const chapter: Phase2Chapter = {artifact:"hardware-interface-model.json",number:"3.1",title:"硬件接口",blocks};
    return renderToStaticMarkup(<Phase2DocumentRenderer chapters={[chapter]} links={[]} onSource={()=>{}} editing={editing} drafts={drafts} tableOperations={tableOperations} onTableOperation={()=>{}}/>);
};

describe("hardware edit regions", () => {
    it("shows controls for imported tables and counts pending deletion or replacement", () => {
        const blocks = hardware.map(block => block.hardwareTableOrigin === "document" ? {
            ...block, documentTable:{key:"output",index:0,title:"Imported"}, cells:[[{text:"A",colSpan:2}],[{text:"B"},{text:"C"}]]
        } : block);
        const html = render(blocks,true);
        expect(html).toContain("编辑表格");
        expect(html).toContain("关联原文表格");
        const operation: Phase2TableOperation = {container_key:"output",draft_key:"document-tables-output",operation:"set_document_tables",
            initial_value:{documentChanges:[{index:0,action:"link",source_id:"T2"}]}};
        expect(hardwareSectionCounts(blocks,{},[operation])).toEqual({source:2,document:0,custom:1,total:3});
        expect(render(blocks,true,{},[operation])).toContain("撤销修改");
        expect(hardwareSectionCounts(blocks,{},[{...operation,initial_value:{documentChanges:[{index:0,action:"delete"}]}}]))
            .toEqual({source:1,document:0,custom:1,total:2});
    });
    it("preserves merged cell geometry when inserting and deleting rows or columns", () => {
        const cells = [[{text:"A",rowSpan:2,colSpan:2},{text:"B"}],[{text:"C"}]];
        const row = resizeDocumentTable(cells,"row",1,true);
        expect(row[0][0].rowSpan).toBe(3);
        expect(row[1]).toEqual([{text:""}]);
        const column = resizeDocumentTable(row,"column",1,true);
        expect(column[0][0].colSpan).toBe(3);
        const after = resizeDocumentTable(column,"row",0,false);
        expect(after[0][0]).toMatchObject({text:"A",rowSpan:2,colSpan:3});
        expect(resizeDocumentTable(after,"column",0,false)[0][0]).toMatchObject({text:"A",rowSpan:2,colSpan:2});
    });
    it("counts each table origin and follows selection/custom draft updates", () => {
        expect(hardwareSectionCounts(hardware)).toEqual({source:1,document:1,custom:1,total:3});
        expect(hardwareSectionCounts(hardware,{selection:[]},[{container_key:"output",draft_key:"hardware-tables-output",operation:"set_tables",initial_value:[]}])).toEqual({source:0,document:1,custom:0,total:1});
    });
    it("shows total and ownership, preserving imported tables during source selection edits", () => {
        const html = render(hardware,true,{selection:[]});
        expect(html).toContain("phase2-edit-flow-output");
        expect(html).toContain("共 2 张表格");
        expect(html).toContain("文档已有 1 张");
        expect(html).toContain("导入表");
        expect(html).not.toContain("原文表</");
        expect(html).toContain("新增输出流表格");
    });
    it("does not wrap the normal document or hide its tables", () => {
        const html = render(hardware,false);
        expect(html).not.toContain("phase2-edit-flow-output");
        expect(html).not.toContain("新增输出流表格");
        expect(html).toContain("导入表");
        expect(html).toContain("原文表");
        expect(html).toContain("自建表");
    });
    it("places functional table actions inside their TR and the add-TR action after it", () => {
        const requirementBinding = {mode:"functional" as const,container_key:"processing",prefix:"TR-A",tablePrefix:"4.1.1",allow_add:true};
        const html = render([
            {type:"paragraph",text:"TR-A-001：处理",businessId:"TR-A-001",requirementBinding,requirementKey:"req",tableGroup:{key:"req-tables",prefix:"4.1.1",refs:[]}},
            {type:"requirement_actions",requirementBinding}
        ],true);
        expect(html).toContain("phase2-edit-tr-header");
        expect(html).toContain("暂无关联表格");
        expect(html.indexOf("为此 TR 新增表格")).toBeLessThan(html.indexOf("新增处理 TR"));
    });
});
