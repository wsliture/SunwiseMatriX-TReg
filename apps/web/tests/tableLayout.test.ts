import {expect, test} from "vitest";
import {projectTables} from "../src/TableLayoutEditor";
import type {Phase2Block} from "../src/api";

test("keeps the shared table with the remaining owner and numbers inserted tables in display order", () => {
    const blocks: Phase2Block[] = [
        {type:"paragraph", tableGroup:{prefix:"4.1.1", key:"A", refs:["T","U"]}},
        {type:"table", localTable:{prefix:"4.1.1", id:"T"}, caption:"共享"},
        {type:"table", localTable:{prefix:"4.1.1", id:"U"}},
        {type:"paragraph", tableGroup:{prefix:"4.1.1", key:"B", refs:["T"]}}
    ];
    expect(projectTables(blocks, []).groups.get("B")?.[0].repeated).toBe(true);
    const result = projectTables(blocks,[{operation:"set_tables", container_key:"A",
        initial_value:[{id:"new",title:"新增",columns:["名称"],rows:[["A"]]},"U"]}]);
    expect(result.groups.get("A")?.map(slot => slot.number)).toEqual(["表4.1.1-1","表4.1.1-2"]);
    expect(result.groups.get("B")?.[0]).toMatchObject({number:"表4.1.1-3",repeated:false,shared:false,block:{caption:"共享"}});
});

test("leaves a usable empty group after deleting all memory tables", () => {
    const result = projectTables([{type:"paragraph",tableGroup:{prefix:"2",key:"memory",refs:["0"]}}],
        [{operation:"set_tables",container_key:"memory",initial_value:[]}]);
    expect(result.groups.get("memory")).toEqual([]);
    expect(result.memoryCount).toBe(0);
});
