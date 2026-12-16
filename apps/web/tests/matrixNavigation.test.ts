import {describe, expect, it, vi} from "vitest";
import {createNavigation, readBootstrap, type Bootstrap} from "../src/matrixNavigation";

const base: Bootstrap = {type: "matrix:planning:bootstrap", projectId: "131", runId: "r-1", token: "private"};

describe("Matrix planning navigation", () => {
    it("accepts only valid initialization messages and drops unrelated fields", () => {
        expect(readBootstrap({...base, type: "matrix:tcgen:bootstrap"})).toBeUndefined();
        expect(readBootstrap({...base, token: ""})).toBeUndefined();
        expect(readBootstrap({...base, runId: null, openRequirementId: "TR1"})?.openRequirementId).toBeUndefined();
        expect(readBootstrap({...base, extra: "ignored", openRequirementId: "TR1"}))
            .toEqual({...base, openRequirementId: "TR1"});
    });

    it("uses the external identifiers without sending the token", () => {
        const send = vi.fn();
        const navigation = createNavigation(base, send);
        navigation.openCase("TC-GN-002");
        expect(send.mock.calls).toEqual([[{type: "matrix:planning:open-case", projectId: "131",
            planningRunId: "r-1", caseId: "TC-GN-002"}]]);
        expect(navigation.request).toBeUndefined();
    });

    it.each(["", "  ", "x".repeat(201)])("ignores invalid item IDs", value => {
        const send = vi.fn();
        const nav = createNavigation(readBootstrap({...base, openRequirementId: value})!, send);
        nav.openCase(value);
        expect(send).not.toHaveBeenCalled();
        expect(nav.request).toBeUndefined();
    });

    it("acknowledges once per request, including repeated visits to the same requirement", () => {
        const send = vi.fn();
        for (const openRequirementId of ["TR-1", "TR-2", "TR-1"]) {
            const {request} = createNavigation({...base, openRequirementId}, send);
            request!.complete();
            request!.complete();
        }
        expect(send.mock.calls).toEqual(["TR-1", "TR-2", "TR-1"].map(itemId =>
            [{type: "matrix:planning:item-opened", projectId: "131", itemId}]));
    });
});
