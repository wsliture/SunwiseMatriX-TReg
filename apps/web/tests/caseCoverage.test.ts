import {expect, it} from "vitest";
import {analyzeCases, caseGroups} from "../src/CaseCoverage";
import {indexCases, type CaseMapping} from "../src/DynamicCases";
import {buildTopology, layoutTopology} from "../src/TraceTopology";

const nodes = ["root", "chapter", "A", "B", "C", "D"].map((id, orderIndex) => ({
    id, businessId: id, title: id, orderIndex, artifact: "test", level: 1,
    nodeType: orderIndex < 2 ? "section" : "requirement",
    parentId: [null, "root", "chapter", "chapter", "root", null][orderIndex],
    content: {text: id + "采集"}
}));
const requirements = nodes.slice(2);
const tc = {caseId: "TC", caseName: "共享", status: "未通过" as const};
function analyze(rows: CaseMapping) {
    return analyzeCases(nodes, requirements, indexCases(rows, requirements));
}

it("counts covered TRs independently of status, shared cases and unknown references", () => {
    const data = analyze([{A: [tc, tc]}, {B: [tc]}, {C: []}, {X: [tc]}]);
    expect(data.rate).toBe(50);
    expect(data.byNode.get("A")).toEqual([tc]);
    expect(data.unmatched).toEqual(["X"]);
    expect([...data.missing]).toEqual(["C", "D"]);
    expect(data.counts.get("root")).toEqual({covered: 2, total: 3});
    expect(data.counts.get("chapter")).toEqual({covered: 2, total: 2});
    expect(caseGroups(data.items, "covered", "b采集").get("chapter")?.length).toBe(1);
    expect(caseGroups(data.items, "uncovered", "A").size).toBe(0);
});
it("distinguishes empty, complete and absent requirements", () => {
    expect(analyze([]).rate).toBe(0);
    expect(analyze(requirements.map(node => ({[node.id]: [tc]}))).rate).toBe(100);
    expect(analyzeCases([], [], indexCases([], [])).total).toBe(0);
});
it("adds collapsible gap cards for orphan TRs without changing test counts", () => {
    const graph = buildTopology({documents: [], requirements, links: []});
    const data = analyze([{A: [tc]}]);
    const keys = new Set([...graph.defaults, ...data.byNode.keys()]);
    const layout = () => layoutTopology(graph, keys, data.byNode, data.missing);
    expect(layout().edges.filter(e => e.secondary).map(e => e.to.location.requirementId)).toEqual(["B", "C", "D"]);
    expect(layout().boxes.filter(box => box.test)).toHaveLength(1);
    keys.delete("B");
    expect(layout().edges.filter(e => e.secondary)).toHaveLength(2);
});
