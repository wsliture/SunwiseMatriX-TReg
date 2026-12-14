import {describe, expect, it} from "vitest";
import {buildTopology, layoutTopology} from "../src/TraceTopology";
import type {ReviewData} from "../src/api";

function fixture() {
    const nodes = ["a", "b"].map((id, orderIndex) => ({
        id, orderIndex, documentId: "doc", title: id, level: 1, sourceRef: id
    }));
    const documents = ["doc", "empty"].map(id => ({
        id, name: id, parseStatus: "done", nodes: id === "doc" ? nodes : []
    }));
    const requirements = ["shared", "orphan"].map((id, orderIndex) => ({
        id, orderIndex, title: id, nodeType: "requirement", businessId: id, artifact: "test", level: 1
    }));
    const links: ReviewData["links"] = nodes.map(sourceNode => ({
        id: sourceNode.id, sourceNode, sourceNodeId: sourceNode.id,
        targetNodeId: requirements[0].id, targetNode: requirements[0]
    }));
    return buildTopology({documents, requirements, links: [...links, links[0]]});
}

describe("trace topology", () => {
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
    it("hides all TR cards at chapter depth", () => {
        expect(layoutTopology(fixture(), new Set(["doc"])).boxes.map(box => box.key)).toEqual(["a", "b", "doc", "empty"]);
    });
});
