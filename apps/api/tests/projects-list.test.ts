import {describe, expect, it, vi} from "vitest";
import {ProjectsController, ProjectsService} from "../src/projects.js";

vi.mock("bullmq", () => ({Queue: class {}}));
vi.mock("ioredis", () => ({Redis: class {}}));

function fixture(total: number) {
    const createdAt = new Date("2026-11-23T00:00:00Z");
    const findMany = vi.fn(async () => [{id: "p1", name: "CNAS", createdAt, status: "REBUILDING", runs: [],
        editRuns: [{status: "QUEUED", progress: 0, createdAt}]}]);
    const count = vi.fn(async () => total);
    const tx = {project: {findMany, count}, $queryRaw: async () => [{now: createdAt}]};
    const db = {$transaction: async (read: (client: typeof tx) => unknown) => read(tx)};
    const service = new ProjectsService(db as never);
    return {controller: new ProjectsController(service), count, findMany};
}

describe("project list pagination", () => {
    it("applies literal case-insensitive search to the count and page query", async () => {
        const {controller, count, findMany} = fixture(19);
        const where = {name: {contains: "CNAS\\%\\_\\\\lab", mode: "insensitive"}};
        const result = await controller.listPage(" CNAS%_\\lab ", "2");
        expect(count).toHaveBeenCalledWith({where});
        expect(findMany).toHaveBeenCalledWith({
            where, skip: 9, take: 9, orderBy: [{createdAt: "desc"}, {id: "desc"}],
            select: {
                id: true, name: true, createdAt: true, status: true,
                runs: expect.objectContaining({take: 1}),
                editRuns: expect.objectContaining({take: 1})
            }
        });
        expect(result).toEqual({total: 19, page: 2, pageSize: 9, items: [{
            id: "p1", name: "CNAS", status: "REBUILDING", createdAt: expect.any(Date),
            currentActivity: {type: "PUBLISH", status: "QUEUED", progress: 0}
        }]});
    });

    it("returns the final available page when the requested page is out of range", async () => {
        const {controller, findMany} = fixture(10);
        await expect(controller.listPage("", "999")).resolves.toMatchObject({total: 10, page: 2});
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({skip: 9}));
    });

    it("returns an empty first page for a search with no matches", async () => {
        const {controller, findMany} = fixture(0);
        findMany.mockResolvedValueOnce([]);
        await expect(controller.listPage("missing", "7")).resolves.toEqual({items: [], total: 0, page: 1, pageSize: 9});
    });

    it.each(["", "0", "-1", "1.5", "1e2", "9007199254740992", ["1", "2"]])("rejects invalid page %j", rawPage => {
        const {controller, count} = fixture(10);
        expect(() => controller.listPage("", rawPage)).toThrow("页码必须为正整数");
        expect(count).not.toHaveBeenCalled();
    });

    it("preserves the unpaginated route and its relation selection", async () => {
        const {controller, findMany} = fixture(10);
        await expect(controller.list()).resolves.toEqual([expect.objectContaining({id: "p1", runs: []})]);
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({include: expect.objectContaining({documents: true})}));
    });
});

describe("project dashboard", () => {
    function dashboardFixture(total: number) {
        const now = new Date("2026-12-24T12:00:00Z");
        const projects = Array.from({length: total}, (_, i) => ({id: `p${i}`, name: `Project ${i}`, source: "MANUAL", sourceVersion: 1,
            status: "PENDING_GENERATION", workspacePath: "/missing", createdAt: now, updatedAt: now, runs: [], editRuns: []}));
        const findMany = vi.fn(async ({where}: {where: {projectId: {in: string[]}}}) => where.projectId.in.flatMap(id =>
            Array.from({length: Number(id.slice(1)) % 3 + 1}, (_, i) => ({projectId: id, nodeType: "requirement", businessId: `req-${i}`, artifact: "", content: {}}))));
        const tx = {$queryRaw: async () => [{now}], project: {findMany: async () => projects}, testRequirementNode: {findMany}};
        const db = {$transaction: async (read: (client: typeof tx) => unknown) => read(tx)};
        return {controller: new ProjectsController(new ProjectsService(db as never)), findMany};
    }
    it.each([[undefined, 20], ["20", 20], ["50", 50], ["100", 100]] as const)("supports dashboard page size %s", async (raw, size) => {
        const {controller, findMany} = dashboardFixture(121);
        const result = await controller.dashboard("", "2", "", raw);
        const ids = Array.from({length: Math.min(size, 121 - size)}, (_, i) => `p${size + i}`);
        expect(result).toMatchObject({total: 121, page: 2, pageSize: size});
        expect(result.items.map(p => p.id)).toEqual(ids);
        expect(result.items.map(p => p.requirementCount)).toEqual(ids.map(id => Number(id.slice(1)) % 3 + 1));
        expect(findMany).toHaveBeenCalledTimes(1);
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({where: {projectId: {in: ids}}}));
    });
    it.each(["0", "6", "200", "50.0", "", "foo"])("rejects unsupported page size %s", raw => {
        const {controller, findMany} = dashboardFixture(121);
        expect(() => controller.dashboard("", "1", "", raw)).toThrow("每页项目数必须为 20、50 或 100");
        expect(findMany).not.toHaveBeenCalled();
    });
    it("clamps the page after deletion or filtering and skips node queries for empty results", async () => {
        const {controller, findMany} = dashboardFixture(21);
        await expect(controller.dashboard("", "999", "", "20")).resolves.toMatchObject({total: 21, page: 2, items: [{id: "p20"}]});
        findMany.mockClear();
        await expect(controller.dashboard("missing", "3", "", "100")).resolves.toMatchObject({total: 0, page: 1, pageSize: 100, items: []});
        expect(findMany).not.toHaveBeenCalled();
    });
    it("counts global statuses while filtering results and excludes previous source versions", async () => {
        const now = new Date("2026-12-24T12:00:00Z");
        const project = (id: string, status: string, runStatus?: string, sourceVersion = 1, runVersion = sourceVersion) => ({
            id, name: id, source: "MANUAL", sourceVersion, status, workspacePath: "/missing", createdAt: now, updatedAt: now,
            runs: runStatus ? [{id: id + "-run", status: runStatus, sourceVersion: runVersion, createdAt: now, progress: 36, accumulatedElapsedMs: 0}] : [], editRuns: []
        });
        const projects = [project("running", "GENERATING", "RUNNING"), project("old", "PENDING_GENERATION", "SUCCEEDED", 2, 1),
            project("completed", "READY_FOR_REVIEW", "SUCCEEDED"), project("stopped", "FAILED", "CANCELLED"), project("failed", "FAILED", "FAILED")];
        const tx = {$queryRaw: async () => [{now}], project: {findMany: async () => projects},
            testRequirementNode: {findMany: async () => []}};
        const db = {$transaction: async (read: (client: typeof tx) => unknown) => read(tx)};
        const service = new ProjectsService(db as never);
        const result = await service.dashboard("old", 1, "PENDING");
        expect(result.statistics).toEqual({total: 5, running: 1, completed: 1, stopped: 1, failed: 1});
        expect(result.items).toEqual([expect.objectContaining({id: "old", latestRun: null, hasHistory: true, coverage: null, requirementCount: null})]);
    });
});
