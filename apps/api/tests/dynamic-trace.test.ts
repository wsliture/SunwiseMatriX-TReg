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
    return {fetch, setting, mappings, run, query: (id?: string) => dynamicTrace(db, "local", id)};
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
    expect(fetch).toHaveBeenCalledWith("http://matrix.intra:8080/tc/api/traceability", expect.objectContaining({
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

it("distinguishes unpublished from transport or payload errors", async () => {
    const {fetch, query} = fixture();
    fetch.mockResolvedValueOnce(Response.json({error_code: "MATRIX_DESIGN_NOT_PUBLISHED"}, {status: 404}));
    await expect(query()).rejects.toMatchObject({status: 404, response: {message: "该策划轮次尚无已发布用例"}});
    for (const response of [Response.json({}, {status: 404}), Response.json([], {status: 201}),
        Response.json({result: []}), Response.json([{TR: [{caseId: "1", caseName: "a", status: "unknown"}]}])]) {
        fetch.mockResolvedValueOnce(response);
        await expect(query()).rejects.toMatchObject({status: 502});
    }
    fetch.mockRejectedValueOnce(new Error("offline"));
    await expect(query()).rejects.toMatchObject({status: 502});
});
