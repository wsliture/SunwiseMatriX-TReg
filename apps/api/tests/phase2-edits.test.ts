import {mkdtemp, mkdir, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {describe, expect, it, vi} from "vitest";
import {Phase2EditsService} from "../src/phase2-edits.js";
import type {PrismaService} from "../src/prisma.js";

vi.mock("ioredis", () => ({Redis: class {}}));
vi.mock("bullmq", () => ({Queue: class { async add() {} }}));

function editingFixture(workspacePath = "/fixture") {
    const create = vi.fn(async () => ({id: "edit-1"}));
    const tx = {
        $queryRaw: vi.fn(),
        phase2Run: {findFirst: vi.fn()},
        phase2EditRun: {create, findFirst: vi.fn()},
        project: {update: vi.fn(), findUniqueOrThrow: vi.fn(async () => ({workspacePath}))},
        auditLog: {create: vi.fn()}
    };
    const db = {
        project: {findUniqueOrThrow: vi.fn(async () => ({workspacePath}))},
        phase2Run: tx.phase2Run,
        phase2EditRun: {findFirst: vi.fn()},
        $transaction: (action: (client: typeof tx) => unknown) => action(tx)
    } as unknown as PrismaService;
    return {service: new Phase2EditsService(db), create, generation: tx.phase2Run.findFirst};
}

describe("batch edits with timestamp-based version display", () => {
    const user = {id: "user", role: "ADMIN"};
    const edit = {expected_revision: "rev", changes: [{edit_key: "field", value: "updated"}]};

    it.each([
        [{}, ""],
        [{version_name: "  旧客户端版本名称  "}, "旧客户端版本名称"]
    ] as const)("enqueues an edit with optional name %j", async (fields, name) => {
        const {service, create} = editingFixture();
        await expect(service.createBatch("project", user, {...edit, ...fields}))
            .resolves.toMatchObject({id: "edit-1", publicationStatus: "QUEUED"});
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({request: expect.objectContaining({version_name: name})})
        }));
    });

    it("queues an empty layout as removal of the last table, but rejects a missing layout", async () => {
        const {service, create} = editingFixture();
        const op = {container_key: Buffer.from(JSON.stringify({artifact: "chapter2-system-overview.json",
            field: "memory_io_summary"})).toString("base64url"), operation: "set_tables"};
        const body = {expected_revision: "rev", table_operations: [op]};
        await expect(service.createBatch("project", user, body)).rejects.toThrow("table_operations格式无效");
        const table_operations = [{...op, initial_value: []}];
        await service.createBatch("project", user, {...body, table_operations});
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({request: expect.objectContaining({table_operations})})
        }));
    });

    it("keeps the length limit for named versions", async () => {
        const {service} = editingFixture();
        await expect(service.createBatch("project", user, {...edit, version_name: "X".repeat(51)}))
            .rejects.toThrow("版本名称不能超过50个字符");
    });
});

it("queues an exclusive coverage edit only after generation and checks permissions", async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), "phase2-coverage-api-"));
    const reports = path.join(workspace, ".matrix", "reports");
    await mkdir(reports, {recursive: true});
    await writeFile(path.join(reports, "phase2-test-requirements.docx"), "published");
    const {service, create, generation} = editingFixture(workspace);
    const user = {id: "user", role: "REVIEWER"};
    const coverage_operations = [{source_ref: "primary::SRS-1", classification: "requirement"}];
    const body = {expected_revision: "rev", coverage_operations};
    await expect(service.createBatch("project", {...user, role: "VIEWER"}, body)).rejects.toThrow("没有编辑权限");
    await expect(service.createBatch("project", user, {...body, coverage_operations: [{source_ref: "a", classification: "covered"}]})).rejects.toThrow("coverage_operations格式无效");
    await expect(service.createBatch("project", user, {...body, changes: [{edit_key: "x", value: "y"}]})).rejects.toThrow("单独提交");
    generation.mockResolvedValueOnce({id: "generation", currentStage: "active"} as never);
    await expect(service.createBatch("project", user, body)).rejects.toThrow("生成完成后");
    await expect(service.createBatch("project", user, body)).resolves.toMatchObject({id: "edit-1", publicationStatus: "QUEUED"});
    expect(create).toHaveBeenCalledWith(expect.objectContaining({data: expect.objectContaining({request: expect.objectContaining({coverage_operations, generation_mode: false})})}));
});
