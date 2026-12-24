import {expect, it} from "vitest";
import {filterTree, indexCoverage} from "../src/Coverage";
import {buildTopology, layoutTopology} from "../src/TraceTopology";

const nodes = ["root", "parent", "child", "gap"].map((id, i) => ({
    id, documentId: "doc", title: id, sourceRef: id, orderIndex: i, level: i + 1,
    parentId: [null, "root", "parent", "root"][i], number: String(i)
}));
const documents = [{id: "doc", name: "SRS", nodes, parseStatus: "done"}];
const items = nodes.slice(1).map(node => ({
    ...node, sourceNodeId: node.id, sectionTitle: node.title, sectionNumber: node.number,
    documentName: "SRS", coverageStatus: node.id === "child" ? "covered" as const : "uncovered" as const, covered: node.id === "child", requirementIds: node.id === "child" ? ["TR"] : []
}));
const index = indexCoverage({documents, requirementCoverageDetails: {items, total: 3, covered: 1, uncovered: 2, nonRequirement: 0, applicable: 3}});
it("keeps ancestors in filtered results and partial parents in uncovered counts", () => {
    expect(index.has("root")).toBe(false);
    expect(index.get("parent")?.status).toBe("partial");
    expect(filterTree(nodes, index, "uncovered", "").map(n => n.id)).toEqual(["root", "parent", "gap"]);
    expect(filterTree(nodes, index, "covered", "CHILD")).toEqual(nodes.slice(0, 3));
    expect(filterTree(nodes, index, "all", "3")).toEqual([nodes[0], nodes[3]]);
});
it("adds navigable dashed notices only on demand and respects collapsing", () => {
    const input = {documents, requirements: [], links: []};
    expect(buildTopology(input).sections).toHaveLength(0);
    const graph = buildTopology(input, index);
    const {edges, boxes} = layoutTopology(graph, graph.defaults);
    expect(edges.filter(edge => edge.secondary).map(edge => edge.to.location.sourceNodeId)).toEqual(["parent", "gap"]);
    expect(boxes.some(box => box.location.requirementId)).toBe(false);
    expect(layoutTopology(graph, new Set(["doc"])).boxes).toHaveLength(3);
});

it("keeps non-requirements out of uncovered filters and topology even with covered descendants", () => {
    const classified = items.map(item => item.sourceRef === "parent" ? {...item, coverageStatus: "non_requirement" as const} : item);
    const next = indexCoverage({documents, requirementCoverageDetails: {items: classified, total: 3, covered: 1, uncovered: 1, nonRequirement: 1, applicable: 2}});
    expect(next.get("parent")?.status).toBe("non_requirement");
    expect(filterTree(nodes, next, "non_requirement", "").map(n => n.id)).toEqual(["root", "parent"]);
    expect(filterTree(nodes, next, "uncovered", "").map(n => n.id)).toEqual(["root", "gap"]);
    expect(buildTopology({documents, requirements: [], links: []}, next).sections.map(s => s.node.id)).toEqual(["gap"]);
});
