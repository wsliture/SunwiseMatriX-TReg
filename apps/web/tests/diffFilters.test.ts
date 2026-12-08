import {describe, expect, it} from "vitest";
import type {RequirementChange} from "../src/api";
import {changeMatchesKind, diffFacetSummary, isScopeChapter, isScopeOnlyChange} from "../src/diffFilters";

const change = (value: Partial<RequirementChange>): RequirementChange => ({entityUid: "uid", type: "MODIFIED", ...value});


describe("requirement diff facet filters", () => {
    it("includes mixed content changes in the traceability facet", () => {
        const mixed = change({changedFields: ["content.description", "sourceRefs"]});
        expect(changeMatchesKind(mixed, "TRACE_CHANGED")).toBe(true);
        expect(changeMatchesKind(mixed, "MODIFIED")).toBe(true)
    });

    it("does not report ordinary content edits as traceability changes", () => {
        expect(changeMatchesKind(change({changedFields: ["content.description"]}), "TRACE_CHANGED")).toBe(false)
    });

    it("counts traceability as a facet independently from the primary type", () => {
        expect(diffFacetSummary([change({changedFields: ["source_refs"]})], {MODIFIED: 1}).TRACE_CHANGED).toBe(1)
    })
});

describe("embedded comparison scope", () => {
    const node = (artifact: string) => ({artifact} as NonNullable<RequirementChange["before"]>);

    it("recognizes chapter 1 without hiding chapter 10", () => {
        expect(isScopeChapter("chapter1-scope.json", "1")).toBe(true);
        expect(isScopeChapter(undefined, "1.3")).toBe(true);
        expect(isScopeChapter(undefined, "10.1")).toBe(false);
    });

    it("hides changes confined to chapter 1 and keeps moves with a visible side", () => {
        expect(isScopeOnlyChange(change({before: node("chapter1-scope.json")}))).toBe(true);
        expect(isScopeOnlyChange(change({before: node("chapter1-scope.json"),
            after: node("chapter2-system-overview.json")}))).toBe(false);
    });
});
