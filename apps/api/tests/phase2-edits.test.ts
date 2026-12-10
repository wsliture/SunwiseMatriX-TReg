import {describe, expect, it, vi} from "vitest";
import {Phase2EditsService} from "../src/phase2-edits.js";
import type {PrismaService} from "../src/prisma.js";

vi.mock("ioredis", () => ({Redis: class {}}));
vi.mock("bullmq", () => ({Queue: class { async add() {} }}));

function editingFixture() {
    const create = vi.fn(async () => ({id: "edit-1"}));
    const tx = {
        $queryRaw: vi.fn(),
        phase2Run: {findFirst: vi.fn()},
        phase2EditRun: {create, findFirst: vi.fn()},
        project: {update: vi.fn()},
        auditLog: {create: vi.fn()}
    };
    const db = {
        project: {findUniqueOrThrow: vi.fn(async () => ({workspacePath: "/fixture"}))},
        phase2Run: tx.phase2Run,
        phase2EditRun: {findFirst: vi.fn()},
        $transaction: (action: (client: typeof tx) => unknown) => action(tx)
    } as unknown as PrismaService;
    return {service: new Phase2EditsService(db), create};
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

    it("keeps the length limit for named versions", async () => {
        const {service} = editingFixture();
        await expect(service.createBatch("project", user, {...edit, version_name: "X".repeat(51)}))
            .rejects.toThrow("版本名称不能超过50个字符");
    });
});
