import {afterEach, describe, expect, it, vi} from "vitest";
import type {PrismaService} from "../src/prisma.js";
import type {RunsService} from "../src/runs.js";
import {MatrixPlanningController} from "../src/matrix-planning.js";

vi.mock("../src/projects.js", () => ({findProjectRoot: vi.fn(), REQUIRED: []}));
vi.mock("../src/runs.js", () => ({RunsService: class {}}));

function fixture() {
    const mapping = vi.fn(({where}) => Promise.resolve({
        externalProjectId: "131", projectId: "internal", phase2RunId: "phase-" + where.toolId_runId.runId
    }));
    const run = vi.fn(({where}) => Promise.resolve({id: where.id}));
    const db = {
        matrixPlanningRun: {findUnique: mapping},
        phase2Run: {findFirst: run},
        systemSetting: {findUnique: vi.fn(async () => ({value: "http://127.0.0.1:3011/jeecg-boot"}))}
    };
    return {controller: new MatrixPlanningController(db as unknown as PrismaService, {} as RunsService), mapping, run};
}

afterEach(() => vi.unstubAllGlobals());

describe("Matrix planning iframe endpoints", () => {
    it("returns only the configured Matrix origin to bootstrap the iframe", async () => {
        await expect(fixture().controller.iframeConfig()).resolves.toEqual({origin: "http://127.0.0.1:3011"});
    });

    it("resolves each run separately, without falling back to a different project or run", async () => {
        const {controller, mapping, run} = fixture();
        await expect(controller.iframeRun({projectId: "131", runId: "first"}))
            .resolves.toEqual({projectId: "internal", runId: "phase-first"});
        await expect(controller.iframeRun({projectId: "131", runId: "next"}))
            .resolves.toEqual({projectId: "internal", runId: "phase-next"});
        expect(run).toHaveBeenCalledWith(expect.objectContaining({where: {
            id: "phase-next", projectId: "internal", project: {source: "MATRIX"}
        }}));
        await expect(controller.iframeRun({projectId: "other", runId: "first"})).rejects.toThrow("未找到");
        mapping.mockResolvedValueOnce(null as never);
        await expect(controller.iframeRun({projectId: "131", runId: "missing"})).rejects.toThrow("未找到");
    });

    it("forwards the token and project to the configured base path exactly once", async () => {
        const fetch = vi.fn(async () => Response.json({success: true, code: 200, result: {projectId: "131", sessionId: "900108"}}));
        vi.stubGlobal("fetch", fetch);
        await expect(fixture().controller.iframeSession({projectId: "131"}, "fixture-token"))
            .resolves.toEqual({projectId: "131", sessionId: "900108"});
        expect(fetch).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:3011/jeecg-boot/matrix/tools/sessions/start",
            expect.objectContaining({method: "POST", redirect: "error",
                headers: {"Content-Type": "application/json", "X-Access-Token": "fixture-token"},
                body: JSON.stringify({projectId: "131", toolId: "planning"})}));
    });

    it("rejects an upstream response for a different project and an expired token", async () => {
        const fetch = vi.fn()
            .mockResolvedValueOnce(Response.json({success: true, code: 200, result: {projectId: "other", sessionId: "s"}}))
            .mockResolvedValueOnce(Response.json({}, {status: 401}));
        vi.stubGlobal("fetch", fetch);
        const {controller} = fixture();
        await expect(controller.iframeSession({projectId: "131"}, "fixture-token")).rejects.toThrow("未返回有效");
        await expect(controller.iframeSession({projectId: "131"}, "expired")).rejects.toThrow("登录已失效");
    });
});
