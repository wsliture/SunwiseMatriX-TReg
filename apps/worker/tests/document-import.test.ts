import {beforeEach, describe, expect, it, vi} from "vitest";
import {indexProject} from "../src/indexing.js";
import {processDocumentImport} from "../src/document-import.js";

vi.mock("../src/indexing.js", () => ({indexProject: vi.fn()}));

const data = {projectId: "p1", workspacePath: "/source", sourceVersion: 1, autoStart: true};
const runId = "auto-import-p1-1";
const job = (attemptsMade = 0, autoStart = true) => ({data: {...data, autoStart}, attemptsMade, opts: {attempts: 3}});

function fixture(status = "IMPORTING", source = "MANUAL", sourceVersion = 1) {
    let projectStatus = status, runStatus = "", creations = 0;
    const query = vi.fn(async (sql: string, _params?: unknown[]) => {
        if (sql.startsWith("select status")) return {rows: [{status: projectStatus, source, workspacePath: data.workspacePath, sourceVersion}]};
        if (sql.includes("with imported as")) {
            if (projectStatus === "IMPORTING") {projectStatus = "GENERATING"; runStatus = "QUEUED"; creations++;}
        } else if (sql.startsWith("select r.id")) {
            return {rowCount: projectStatus === "GENERATING" && runStatus === "QUEUED" ? 1 : 0};
        } else if (sql.includes("with failed as")) {
            if (runStatus === "QUEUED") {runStatus = "FAILED"; projectStatus = "FAILED";}
        } else if (sql.includes("set status='FAILED'") && projectStatus === "IMPORTING") {
            projectStatus = "FAILED";
        } else if (sql.includes("set status='PENDING_GENERATION'")) {
            projectStatus = "PENDING_GENERATION";
        }
        return {rowCount: 1, rows: []};
    });
    const add = vi.fn(async () => undefined);
    return {query, add, db: {query} as never, queue: {add} as never,
        state: () => ({projectStatus, runStatus, creations}),
        finish: () => {runStatus = "SUCCEEDED"; projectStatus = "READY_FOR_REVIEW";}};
}

beforeEach(() => {vi.resetAllMocks();});

describe("document import automatic generation", () => {
    it("indexes first, then publishes and enqueues a single generation run", async () => {
        const f = fixture();
        await processDocumentImport(f.db, f.queue, job());
        expect(indexProject).toHaveBeenCalledWith(f.db, "p1", "/source", [], {initialImport: true});
        expect(f.query).toHaveBeenCalledWith(expect.stringContaining("run.queued"), ["p1", "/source", 1, runId]);
        expect(f.add).toHaveBeenCalledWith("matrix-phase2", {runId, projectId: "p1"},
            {jobId: runId, removeOnComplete: 100, removeOnFail: 100});
        expect(vi.mocked(indexProject).mock.invocationCallOrder[0]).toBeLessThan(f.add.mock.invocationCallOrder[0]);
        expect(f.state()).toEqual({projectStatus: "GENERATING", runStatus: "QUEUED", creations: 1});
    });

    it("retries the enqueue with the same run ID without indexing or creating again", async () => {
        const f = fixture();
        f.add.mockRejectedValueOnce(new Error("Redis unavailable"));
        await expect(processDocumentImport(f.db, f.queue, job())).rejects.toThrow("Redis unavailable");
        await processDocumentImport(f.db, f.queue, job(1));
        expect(indexProject).toHaveBeenCalledTimes(1);
        expect(f.add).toHaveBeenCalledTimes(2);
        expect(f.add.mock.calls[0]).toEqual(f.add.mock.calls[1]);
        expect(f.state().creations).toBe(1);
        f.finish();
        await processDocumentImport(f.db, f.queue, job(2));
        expect(f.add).toHaveBeenCalledTimes(2);
    });

    it("does not generate after import failure and marks failed on the last attempt", async () => {
        const f = fixture();
        vi.mocked(indexProject).mockRejectedValue(new Error("invalid document"));
        await expect(processDocumentImport(f.db, f.queue, job())).rejects.toThrow("invalid document");
        expect(f.state().projectStatus).toBe("IMPORTING");
        await expect(processDocumentImport(f.db, f.queue, job(2))).rejects.toThrow("invalid document");
        expect(f.state()).toEqual({projectStatus: "FAILED", runStatus: "", creations: 0});
        expect(f.add).not.toHaveBeenCalled();
    });

    it("marks an unstarted generation run failed after exhausting queue retries", async () => {
        const f = fixture();
        f.add.mockRejectedValue(new Error("Redis unavailable"));
        await expect(processDocumentImport(f.db, f.queue, job(2))).rejects.toThrow("Redis unavailable");
        expect(f.state()).toEqual({projectStatus: "FAILED", runStatus: "FAILED", creations: 1});
        expect(f.query).toHaveBeenCalledWith(expect.stringContaining("run.failed"),
            ["p1", "/source", 1, runId, "自动执行入队失败：Redis unavailable"]);
    });

    it("retains pending generation for existing project edits", async () => {
        const f = fixture();
        await processDocumentImport(f.db, f.queue, job(0, false));
        expect(indexProject).toHaveBeenCalledOnce();
        expect(f.state().projectStatus).toBe("PENDING_GENERATION");
        expect(f.add).not.toHaveBeenCalled();
    });

    it.each([["MATRIX", 1], ["MANUAL", 2]])("ignores nonmatching project scope %s %s", async (source, version) => {
        const f = fixture("IMPORTING", source, version);
        await processDocumentImport(f.db, f.queue, job());
        expect(indexProject).not.toHaveBeenCalled();
        expect(f.add).not.toHaveBeenCalled();
    });
});
