import {describe, expect, it} from "vitest";
import {indexCases} from "../src/DynamicCases";
import {buildTopology, layoutTopology} from "../src/TraceTopology";
import type {ReviewData} from "../src/api";

function fixture(sectionIds = ["a", "b"], requirementIds = ["shared", "orphan"]) {
    const nodes = sectionIds.map((id, orderIndex) => ({
        id, orderIndex, documentId: "doc", title: id, level: 1, sourceRef: id
    }));
    const documents = ["doc", "empty"].map(id => ({
        id, name: id, parseStatus: "done", nodes: id === "doc" ? nodes : []
    }));
    const requirements = requirementIds.map((id, orderIndex) => ({
        id, orderIndex, title: id, nodeType: "requirement", businessId: id, artifact: "test", level: 1
    }));
    const links: ReviewData["links"] = nodes.map(sourceNode => ({
        id: sourceNode.id, sourceNode, sourceNodeId: sourceNode.id,
        targetNodeId: requirements[0].id, targetNode: requirements[0]
    }));
    return buildTopology({documents, requirements, links: [...links, links[0]]});
}

describe("trace topology", () => {
    it("expands every section by default even for large projects", () => {
        const graph = fixture(["a", "b", "c"], Array.from({length: 200}, (_, i) => "tr-" + i));
        const {edges} = layoutTopology(graph, graph.defaults);
        expect(edges.filter(edge => edge.to.key === "tr-0").map(edge => edge.from.key)).toEqual(["a", "b", "c"]);
    });
    it("keeps empty documents and places each TR once with deduplicated links", () => {
        const graph = fixture();
        const {boxes, edges} = layoutTopology(graph, graph.defaults);
        expect(boxes.filter(box => box.tier === "document")).toHaveLength(2);
        expect(boxes.filter(box => box.tier === "requirement")).toHaveLength(2);
        expect(edges.filter(edge => edge.to.key === "shared").map(edge => edge.secondary)).toEqual([false, true]);
        expect(edges.some(edge => edge.to.key === "orphan")).toBe(false);
    });
    it("uses the remaining visible source for navigation when the first source is collapsed", () => {
        const graph = fixture();
        const {boxes} = layoutTopology(graph, new Set(["doc", "b"]));
        expect(boxes.find(box => box.key === "shared")?.location).toEqual({
            documentId: "doc", sourceNodeId: "b", requirementId: "shared"
        });
    });
    it("counts distinct IDs globally and keeps separate ordered branches even for unlinked requirements", () => {
        const first = {caseId: "TC1", caseName: "共享", status: "已通过" as const};
        const second = {...first, caseId: "TC2"};
        const cases = indexCases([{A: [second, first, first]}, {B: [first]}, {C: []}, {D: [{...first, caseId: "TC3"}]}],
            [{id: "shared", businessId: "A"}, {id: "orphan", businessId: "B"}]);
        expect(cases.count).toBe(3);
        const graph = fixture();
        const expanded = new Set([...graph.defaults, "shared", "orphan"]);
        const cards = layoutTopology(graph, expanded, cases.byNode).boxes.filter(b => b.test);
        expect(cards.map(c => c.badge)).toEqual(["TC2", "TC1", "TC1"]);
        expect(new Set(cards.map(c => c.key)).size).toBe(3);
        expect(cards[1].y - cards[0].y).toBeGreaterThan(58);
        expanded.delete("shared");
        expect(layoutTopology(graph, expanded, cases.byNode).boxes.filter(b => b.test)).toHaveLength(1);
    });
    it("hides all TR cards at chapter depth", () => {
        expect(layoutTopology(fixture(), new Set(["doc"])).boxes.map(box => box.key)).toEqual(["a", "b", "doc", "empty"]);
    });
});
