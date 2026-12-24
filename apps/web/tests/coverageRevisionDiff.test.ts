import {expect, it} from "vitest";
import type {Phase2Chapter} from "../src/api";
import {coverageRevisionDiff} from "../src/coverageRevisionDiff";

function version(value: string, ids: string[] = []): Phase2Chapter[] {
    return [{artifact: "phase2-test-traceability.json", number: "6", title: "测试需求覆盖性说明",
        blocks: [{type: "table", rows: [["需求规格说明", "1.1", "标识", value]],
            coverageRows: [{sourceRef: "primary::SRS-1.1", targetIds: ids}]}]}];
}
it("compares source classification changes using saved chapter-six rows", () => {
    expect(coverageRevisionDiff(version("非测试需求项"), version("未覆盖"))).toMatchObject([
        {sourceRef: "primary::SRS-1.1", beforeStatus: "非需求", afterStatus: "未覆盖"}
    ]);
    expect(coverageRevisionDiff(version("未覆盖"), version("TR-01", ["TR-01"]))).toMatchObject([
        {beforeStatus: "未覆盖", afterStatus: "已覆盖"}
    ]);
    expect(coverageRevisionDiff(version("TR-01", ["TR-01"]), version("TR-02", ["TR-02"]))).toEqual([]);
});
