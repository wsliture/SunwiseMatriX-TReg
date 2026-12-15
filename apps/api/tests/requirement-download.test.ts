import "reflect-metadata";
import {Module} from "@nestjs/common";
import {NestFactory} from "@nestjs/core";
import {FastifyAdapter, type NestFastifyApplication} from "@nestjs/platform-fastify";
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {afterAll, beforeAll, beforeEach, expect, it, vi} from "vitest";
import {AuthGuard} from "../src/auth.js";
import {MatrixPlanningController} from "../src/matrix-planning.js";
import {PrismaService} from "../src/prisma.js";
import {RunsService} from "../src/runs.js";

vi.mock("../src/projects.js", () => ({findProjectRoot: vi.fn(), REQUIRED: []}));
vi.mock("../src/runs.js", () => ({RunsService: class {}}));

const mapping = vi.fn(), run = vi.fn(), revision = vi.fn();
const db = {matrixPlanningRun: {findUnique: mapping}, phase2Run: {findFirst: run}, requirementRevision: {findFirst: revision}};
@Module({
    controllers: [MatrixPlanningController],
    providers: [{provide: PrismaService, useValue: db}, {provide: RunsService, useValue: {}}]
})
class DownloadModule {}

let app: NestFastifyApplication, workspace: string;
const snapshot = (id: string) => ({id, storagePath: path.join(workspace, ".matrix", "history", "revisions", id)});
const bytes = (id: string) => Buffer.concat([Buffer.from([80, 75, 3, 4, 0, 255]), Buffer.from(id)]);
const example = "runId=r-20261210-0001&projectId=131";
const get = (query = example) => app.inject({method: "GET", url: "/api/requirement-download?" + query});

beforeAll(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), "matrix-download-"));
    for (const id of ["v1", "v2"]) {
        const reports = path.join(snapshot(id).storagePath, "reports");
        await mkdir(reports, {recursive: true});
        await writeFile(path.join(reports, "phase2-test-requirements.docx"), bytes(id));
    }
    app = await NestFactory.create<NestFastifyApplication>(DownloadModule, new FastifyAdapter(), {logger: false, abortOnError: false});
    // Vitest 的转译器不生成 Nest 构造函数参数元数据。
    Object.assign(app.get(MatrixPlanningController), {db});
    app.useGlobalGuards(new AuthGuard(db as unknown as PrismaService));
    app.setGlobalPrefix("api");
    await app.init();
});
afterAll(async () => {
    await app?.close();
    await rm(workspace, {recursive: true, force: true});
});
beforeEach(() => {
    vi.resetAllMocks();
    mapping.mockResolvedValue({externalProjectId: "131", projectId: "internal", phase2RunId: "phase1"});
    run.mockResolvedValue({project: {workspacePath: workspace}});
    revision.mockResolvedValue(snapshot("v1"));
});

it("downloads the latest published bytes without authentication and ignores unpublished changes", async () => {
    const response = await get();
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(bytes("v1"));
    expect(response.headers["content-type"]).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(response.headers["content-disposition"]).toContain(encodeURIComponent("第三方测试需求.docx"));
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(mapping).toHaveBeenCalledWith(expect.objectContaining({where: {toolId_runId: {toolId: "planning", runId: "r-20261210-0001"}}}));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({where: {
        id: "phase1", projectId: "internal", status: "SUCCEEDED", project: {source: "MATRIX"}
    }}));
    revision.mockResolvedValue(snapshot("v2"));
    expect((await get(example + "&sessionId=s")).rawPayload).toEqual(bytes("v2"));
    await mkdir(path.join(workspace, ".matrix", "reports"), {recursive: true});
    await writeFile(path.join(workspace, ".matrix", "reports", "phase2-test-requirements.docx"), bytes("draft"));
    expect((await get()).rawPayload).toEqual(bytes("v2"));
    expect(revision).toHaveBeenLastCalledWith(expect.objectContaining({
        where: {projectId: "internal", status: "PUBLISHED"}, orderBy: {sequence: "desc"}
    }));
});

async function checkError(code: number, query = example, reason = "") {
    const response = await get(query);
    expect(response.statusCode).toBe(code);
    expect(response.json()).toEqual({success: false, code, message: expect.stringContaining(reason), result: null});
}
it.each([["projectId=131", "runId"], ["runId=r", "projectId"], ["runId=%20&projectId=131", "runId"],
    [example + "&runId=x", "runId"], [example + "&sessionId=%00", "sessionId"]])("rejects %s", async (query, field) => {
    await checkError(400, query, field);
    expect(mapping).not.toHaveBeenCalled();
});
it("isolates projects and rejects unknown or unsuccessful runs", async () => {
    await checkError(404, "runId=r&projectId=132");
    mapping.mockResolvedValueOnce(null);
    await checkError(404);
    run.mockResolvedValueOnce(null);
    await checkError(404);
    expect(revision).not.toHaveBeenCalled();
});
it("never substitutes another revision when the published document is unavailable", async () => {
    revision.mockResolvedValueOnce(null).mockResolvedValueOnce(snapshot("missing"))
        .mockResolvedValueOnce({...snapshot("v1"), id: "v2"});
    for (let i = 0; i < 3; i++) await checkError(404, example, "未找到该 run 的需求文档");
});
it("hides internal failures", async () => {
    revision.mockRejectedValueOnce(new Error("database error"));
    await checkError(500, example, "下载测试需求文档失败");
});
