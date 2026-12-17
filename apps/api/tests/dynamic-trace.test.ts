import {afterEach, expect, it, vi} from "vitest";
import {dynamicTrace} from "../src/dynamic-trace.js";
import type {PrismaService} from "../src/prisma.js";

afterEach(() => vi.unstubAllGlobals());

function fixture() {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const setting = vi.fn().mockResolvedValue({value: "http://matrix.intra:8080/"});
    const mappings = vi.fn().mockResolvedValue(["a", "b"].map(id =>
        ({phase2RunId: id, runId: "external-" + id, externalProjectId: "131"})));
    const run = vi.fn().mockResolvedValue({id: "b"});
    const db = {systemSetting: {findUnique: setting}, matrixPlanningRun: {findMany: mappings},
        phase2Run: {findFirst: run}} as unknown as PrismaService;
    return {fetch, setting, mappings, run, available: () => dynamicTrace(db, "local", undefined, true), query: (id?: string) => dynamicTrace(db, "local", id)};
}

it("posts the latest mapped Matrix identifiers and keeps the raw array", async () => {
    const {fetch, run, query} = fixture();
    const rows = [{"TR-1": [{caseId: "TC-1", caseName: "采集", status: "未判定"}]}, {"TR-2": []}];
    fetch.mockResolvedValue(Response.json(rows));
    expect(await query()).toEqual(rows);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
        orderBy: [{createdAt: "desc"}, {id: "desc"}],
        where: {projectId: "local", project: {source: "MATRIX"}, id: {in: ["a", "b"]}}
    }));
    expect(fetch).toHaveBeenCalledWith("http://matrix.intra:8080/api/traceability", expect.objectContaining({
        method: "POST", redirect: "error", body: JSON.stringify({projectId: "131", planningRunId: "external-b"})
    }));
});

it("scopes iframe lookups to the exact project and internal run", async () => {
    const {mappings, run, fetch, query} = fixture();
    run.mockResolvedValue({id: "a"});
    fetch.mockResolvedValue(Response.json([]));
    await query("a");
    expect(mappings).toHaveBeenCalledWith(expect.objectContaining({
        where: {toolId: "planning", projectId: "local", phase2RunId: "a"}
    }));
    expect(JSON.parse(fetch.mock.calls[0][1].body).planningRunId).toBe("external-a");
});

it("skips disabled, unmapped and non-Matrix projects", async () => {
    const {setting, mappings, run, fetch, query} = fixture();
    setting.mockResolvedValueOnce(null);
    expect(await query()).toEqual([]);
    mappings.mockResolvedValueOnce([]);
    expect(await query("missing")).toEqual([]);
    run.mockResolvedValueOnce(null);
    expect(await query()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
});

it.each([
    [400, "", 400, "TC_BAD_REQUEST", "请求参数有误，请检查项目 ID 和策划轮次 ID"],
    [404, "MATRIX_PROJECT_UNBOUND", 404, "MATRIX_PROJECT_UNBOUND", "当前项目尚未绑定动态测试项目"],
    [404, "MATRIX_DESIGN_NOT_PUBLISHED", 404, "MATRIX_DESIGN_NOT_PUBLISHED", "该策划轮次尚无已发布用例"],
    [404, "other", 404, "TC_NOT_FOUND", "未找到动态测试追溯资源，请检查服务地址"],
    [409, "", 409, "TC_CONFLICT", "动态测试数据不一致，请刷新后重试"],
    [503, "", 502, "TC_SERVICE_ERROR", "动态测试服务异常，请检查 TC 服务状态"],
    [201, "", 502, "TC_UNKNOWN_ERROR", "动态用例追溯数据获取失败，请稍后重试"]
] as const)("maps HTTP %i %s without exposing upstream details", async (status, code, expected, error_code, message) => {
    const {fetch, query} = fixture();
    fetch.mockResolvedValue(Response.json(status === 201 ? [] : {error_code: code, message: "private"}, {status}));
    await expect(query()).rejects.toMatchObject({status: expected, response: {statusCode: expected, error_code, message}});
});

it("separates invalid payloads, offline service and timeout", async () => {
    const {fetch, query} = fixture();
    for (const response of [new Response("not JSON"), Response.json({result: []}),
        Response.json([{TR: [{caseId: "1", caseName: "a", status: "unknown"}]}])]) {
        fetch.mockResolvedValueOnce(response);
        await expect(query()).rejects.toMatchObject({status: 502, response: {error_code: "TC_INVALID_RESPONSE"}});
    }
    fetch.mockRejectedValue(new Error("offline"));
    await expect(query()).rejects.toMatchObject({status: 502, response: {error_code: "TC_NETWORK_ERROR"}});
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    try {
        await expect(query()).rejects.toMatchObject({status: 504, response: {error_code: "TC_TIMEOUT"}});
    } finally {
        timeout.mockRestore();
    }
});

it("distinguishes an empty successful response from skipped lookups on opt-in", async () => {
    const {setting, mappings, fetch, available} = fixture();
    setting.mockResolvedValueOnce(null);
    expect(await available()).toEqual({availability: "unconfigured", rows: []});
    mappings.mockResolvedValueOnce([]);
    expect(await available()).toEqual({availability: "unmapped", rows: []});
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue(Response.json([]));
    expect(await available()).toEqual({availability: "available", rows: []});
});
