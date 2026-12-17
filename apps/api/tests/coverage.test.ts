import {expect, it} from "vitest";
import {buildCoverage} from "../src/coverage.js";

const documents = [{id: "doc", name: "SRS", nodes: [
    {id: "1", sourceRef: "a", number: "1", title: "接口"},
    {id: "2", sourceRef: "b", number: "1.1", title: "串口"}
]}];
const requirements = [{nodeType: "requirement", businessId: "TR1"}, {nodeType: "heading", businessId: "H"}];
const row = (source_ref: string, ...test_requirement_ids: string[]) => ({source_ref, test_requirement_ids});

it("merges repeated references and counts only direct, indexed requirements", () => {
    const result = buildCoverage([row("a", "H"), row("b", "missing"), row("b", "TR1", "TR1"),
        {...row("unknown"), section_title: "缺失章节"}], documents, requirements);
    expect(result).toMatchObject({total: 3, covered: 1, uncovered: 2, items: [
        {sourceNodeId: "1", covered: false}, {documentId: "doc", sourceNodeId: "2", requirementIds: ["TR1"]},
        {sourceNodeId: null, sectionTitle: "缺失章节"}
    ]});
});
it("distinguishes no trace rows from zero and complete coverage", () => {
    expect(buildCoverage([], documents, requirements)).toMatchObject({total: 0, covered: 0});
    expect(buildCoverage([row("a")], documents, requirements)).toMatchObject({total: 1, uncovered: 1});
    expect(buildCoverage([row("a", "TR1")], documents, requirements)).toMatchObject({total: 1, uncovered: 0});
});
