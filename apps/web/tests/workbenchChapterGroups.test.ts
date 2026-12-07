import {describe, expect, it} from "vitest";
import type {Phase2Chapter} from "../src/api";
import {workbenchChapterGroups} from "../src/workbenchChapterGroups";

const chapter = (number: string, ...headings: string[]): Phase2Chapter => ({
    number, artifact: "fixture.json", title: "",
    blocks: headings.map(text => ({type: "heading", text}))
});

describe("workbench chapter cards", () => {
    it("keeps the system overview and hardware content in their own cards", () => {
        expect(workbenchChapterGroups(chapter("2", "2 系统概述", "2.1 运行环境"))).toEqual([
            {start: 0, end: 2, card: true}
        ]);
        expect(workbenchChapterGroups(chapter("3.1", "3 数据及接口需求", "3.1 硬件接口", "3.1.1 CAN 接口"))).toEqual([
            {start: 0, end: 1, card: false}, {start: 1, end: 3, card: true}
        ]);
    });

    it("separates test themes while preserving their nested headings and test requirements", () => {
        expect(workbenchChapterGroups(chapter("4.1", "4 测试类型说明", "4.1 功能测试", "4.1.1 初始化",
            "4.1.1.1 输入流说明", "4.1.1.2 处理", "4.1.2 维护", "4.1.2.1 输出流说明", "4.1.3 测试要求"))).toEqual([
            {start: 0, end: 2, card: false}, {start: 2, end: 5, card: true}, {start: 5, end: 8, card: true}
        ]);
    });
});
