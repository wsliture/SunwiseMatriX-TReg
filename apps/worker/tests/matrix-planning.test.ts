import {describe, expect, it} from "vitest";
import {classifyCallback, planningProgressPayload, planningSummary} from "../src/matrix-planning.js";

describe("planning summary", () => {
    it("counts distinct source references and requires an indexed target", () => {
        expect(planningSummary({
            summary: {requirement_count: 4},
            rows: [
                {source_ref: "A", test_requirement_ids: ["unindexed"]},
                {source_ref: "A", test_requirement_ids: ["R1", "R2"]},
                {source_ref: "B", test_requirement_ids: ["unindexed"]},
                {source_ref: "C", test_requirement_ids: []}
            ]
        }, new Set(["R1", "R2"]))).toEqual({requirementCount: 4, requirementCoverage: 33.33});
    });

    it("returns zero for an empty source list", () => {
        expect(planningSummary({summary: {requirement_count: 0}, rows: []}, new Set()))
            .toEqual({requirementCount: 0, requirementCoverage: 0});
    });
});

describe("callback receipts", () => {
    it("distinguishes validated success from acknowledged failure", () => {
        expect(classifyCallback(200, {success: true, code: 200, result: {ack: true, state: "COMPLETED"}}, true))
            .toMatchObject({accepted: true, retry: false});
        expect(classifyCallback(200, {success: true, code: 200, result: {ack: true, state: "FAILED", reason: "invalid"}}, true))
            .toMatchObject({accepted: false, retry: false, reason: "invalid"});
    });

    it("stops on UNKNOWN or application errors and retries temporary HTTP errors", () => {
        expect(classifyCallback(200, {success: true, code: 200, result: {ack: false, state: "UNKNOWN"}}, true))
            .toMatchObject({accepted: false, retry: false});
        expect(classifyCallback(200, {success: false, code: 500}, true)).toMatchObject({accepted: false, retry: false});
        expect(classifyCallback(503, null, true)).toMatchObject({retry: true});
    });
});

describe("Matrix progress display", () => {
    const run = {toolId: "tool", runId: "run", status: "RUNNING", attemptCount: 1};

    it.each([
        ["get_functional_other_content_worker_batch:16", 46, "准备第16个非初始化功能需求"],
        ["get_hardware_interface_worker_batch:3", 20, "准备第3个硬件接口"],
        ["get_interface_test_worker_batch:5", 70, "准备第5个接口测试需求"],
        ["finalize_functional_other_content", 52, "生成非初始化功能需求"],
        ["finalize_functional_test_content", 56, "生成4.1：功能测试"],
        ["finalize_phase2_document", 99, "生成最终测试需求文档"],
        ["unknown_stage", 34, "正在生成测试需求"]
    ] as const)("localizes %s without changing percent or IDs", (currentStage, progress, text) => {
        expect(planningProgressPayload({...run, currentStage, progress})).toEqual({
            toolId: "tool", runId: "run", percent: progress, text
        });
    });

    it("keeps queued, retry and resume messages", () => {
        const queued = {...run, status: "QUEUED", progress: 0};
        expect(planningProgressPayload({...queued, attemptCount: 0}).text).toBe("等待生成");
        expect(planningProgressPayload(queued).text).toBe("等待自动重试");
        expect(planningProgressPayload({...queued, currentStage: "resume_queued"}).text).toBe("等待继续执行");
    });
});
