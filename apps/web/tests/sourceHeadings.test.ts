import {describe, expect, it} from "vitest";
import {isSourcePreamble, matchesNumberedSourceHeading} from "../src/sourceHeadings";

describe("source heading matching", () => {
    it.each([
        ["3.2.1.1 80C32 控制器初始化", "80C32 控制器初始化", "3.2.1.1"],
        ["附件 C    遥测参数处理公式说明", "遥测参数处理公式说明", "C"],
        ["A.1  CAN 总线网络结构", "CAN 总线网络结构", "A.1"],
        ["3.2.1.2 CAN 控制器初始化", "CAN __控制器初始化", "3.2.1.2"],
        ["3.2.1.3 DA 输出默认设置", "DA __输出__默认设置", "3.2.1.3"],
        ["3.2.1.5 系统初始化接口设置", "系统__初始__化接口设置", "3.2.1.5"],
        ["3.2.1.5 SYS__INIT", "SYS__INIT", "3.2.1.5"],
    ])("recognizes the existing number in %s", (text, title, number) => {
        expect(matchesNumberedSourceHeading(text, title, number)).toBe(true);
    });

    it("rejects body text mentioning a heading and appendix rows in a table of contents", () => {
        expect(matchesNumberedSourceHeading("初始化功能包括：80C32 控制器初始化。", "80C32 控制器初始化", "3.2.1.1")).toBe(false);
        expect(matchesNumberedSourceHeading("附件 C 遥测参数处理公式说明 37", "遥测参数处理公式说明", "C")).toBe(false);
        expect(matchesNumberedSourceHeading("3.2.1.5 系统初始化接口设置。下一句正文", "系统__初始__化接口设置", "3.2.1.5")).toBe(false);
    });

    it("finds an unnumbered preamble from its source reference", () => {
        expect(isSourcePreamble({sourceRef: "supporting-manual::SRS-PREAMBLE"})).toBe(true);
        expect(isSourcePreamble({sourceRef: "primary::SRS-C", number: "C"})).toBe(false);
    });
});
