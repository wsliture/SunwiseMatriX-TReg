import {describe, expect, it, vi} from "vitest";
import {ProjectsService} from "../src/projects.js";

const {add, materializeDocuments} = vi.hoisted(() => ({add: vi.fn(), materializeDocuments: vi.fn()}));
vi.mock("bullmq", () => ({Queue: class {add = add; getJobs = async () => [];}}));
vi.mock("ioredis", () => ({Redis: class {}}));
vi.mock("../src/project-documents.js", () => ({
    parseSelection: (documents: unknown) => documents, projectDirectory: (id: string) => "/projects/" + id,
    materializeDocuments, discardStage: vi.fn(async () => undefined), sourceFiles: vi.fn(), stageDocuments: vi.fn()
}));

describe("project import scheduling", () => {
    it("automatically starts generation for new manually created projects only", async () => {
        const original = {id: "p1", name: "previous", source: "MANUAL", sourceVersion: 1,
            workspacePath: "/old", status: "PENDING_GENERATION", updatedAt: new Date()};
        const project = {
            findUniqueOrThrow: vi.fn(async () => original),
            create: vi.fn(async ({data}) => ({...data, sourceVersion: 1})),
            update: vi.fn(async ({data}) => ({...original, ...data, sourceVersion: 2}))
        };
        const tx = {project, $queryRaw: vi.fn(), phase2Run: {count: vi.fn(async () => 0)},
            phase2EditRun: {count: vi.fn(async () => 0)}, review: {updateMany: vi.fn()},
            traceLink: {deleteMany: vi.fn()}, document: {deleteMany: vi.fn()}, testRequirementNode: {deleteMany: vi.fn()}};
        const service = new ProjectsService({...tx, $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx)} as never);
        vi.spyOn(service, "sourceDocuments").mockResolvedValue({name: original.name, sourceVersion: 1, documents: [{name: "old.docx", relative: "old.docx"}]});
        const documents = [{token: "token", id: "file"}];
        await service.saveDocuments("alice", {name: "new", documents});
        expect(add).toHaveBeenLastCalledWith("index-project", expect.objectContaining({autoStart: true, sourceVersion: 1}), expect.anything());
        await service.saveDocuments("alice", {name: "updated", sourceVersion: 1, documents}, original.id);
        expect(add).toHaveBeenLastCalledWith("index-project", expect.objectContaining({autoStart: false, sourceVersion: 2}), expect.anything());
    });
});
