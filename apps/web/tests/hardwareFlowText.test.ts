import {expect, test} from "vitest";
import {hardwareFlowText} from "../src/Phase2DocumentRenderer";

test("fills missing hardware flow labels without duplicating existing labels", () => {
    expect(hardwareFlowText("xxyy", "输入流")).toBe("输入流：xxyy");
    expect(hardwareFlowText("pp", "输出流")).toBe("输出流：pp");
    expect(hardwareFlowText("输入流：原文", "输入流")).toBe("输入流：原文");
    expect(hardwareFlowText("输出数据流: 原文", "输出流")).toBe("输出数据流: 原文");
    expect(hardwareFlowText("", "输入流")).toBe("");
    expect(hardwareFlowText("续段")).toBe("续段");
});
