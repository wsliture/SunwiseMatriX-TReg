import {expect, it} from "vitest";
import {groupConsecutiveCoverageIds} from "../src/coverageIds";

it("compresses consecutive coverage identifiers and retains each jump target", () => {
    expect(groupConsecutiveCoverageIds(["TR-JK-003", "TR-JK-004", "TR-JK-008", "TR-JK-009", "TR-JK-10", "IF-HI-001"])).toEqual([
        {label: "TR-JK-003~004", ids: ["TR-JK-003", "TR-JK-004"]},
        {label: "TR-JK-008~009", ids: ["TR-JK-008", "TR-JK-009"]},
        {label: "TR-JK-10", ids: ["TR-JK-10"]},
        {label: "IF-HI-001", ids: ["IF-HI-001"]}
    ])
});
