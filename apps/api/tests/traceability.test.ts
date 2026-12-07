import {describe, expect, it, vi} from "vitest";
import type {PrismaService} from "../src/prisma.js";
import {TraceabilityService} from "../src/traceability.js";

vi.mock("../src/phase2-document.js", () => ({
    buildPhase2Document: vi.fn(async () => ({chapters: []}))
}));

describe("review data project source", () => {
    it.each(["MANUAL", "MATRIX"] as const)("returns the persisted %s source", async source => {
        const project = {id: "p", name: "Project", status: "READY_FOR_REVIEW", source, workspacePath: "workspace", runs: []};
        const db = {
            project: {findUnique: vi.fn().mockResolvedValue(project)},
            document: {findMany: vi.fn().mockResolvedValue([])},
            testRequirementNode: {findMany: vi.fn().mockResolvedValue([])},
            traceLink: {findMany: vi.fn().mockResolvedValue([])}
        } as unknown as PrismaService;

        await expect(new TraceabilityService(db).reviewData(project.id)).resolves.toMatchObject({
            project: {id: project.id, name: project.name, status: project.status, source},
            phase2Document: {chapters: []}
        });
    });
});
