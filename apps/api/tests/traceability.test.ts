import {mkdir, mkdtemp, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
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

it("reports the screenshot example as 100% then drops to 96.77% after confirmation", async () => {
    const workspacePath = await mkdtemp(path.join(tmpdir(), "coverage-review-data-"));
    const data = path.join(workspacePath, ".matrix", "data");
    await mkdir(data, {recursive: true});
    const file = path.join(data, "phase2-test-traceability.json");
    const rows = Array.from({length: 54}, (_, index) => ({
        source_ref: `primary::SRS-${index + 1}`, test_requirement_ids: index < 30 ? ["TR-GN-001"] : [],
        classification: index < 30 ? "requirement" : "non_requirement"
    }));
    const project = {id: "p", name: "Project", status: "READY_FOR_REVIEW", source: "MANUAL", workspacePath, runs: []};
    const db = {project: {findUnique: vi.fn().mockResolvedValue(project)}, document: {findMany: vi.fn().mockResolvedValue([])},
        testRequirementNode: {findMany: vi.fn().mockResolvedValue([{nodeType: "requirement", businessId: "TR-GN-001"}])},
        traceLink: {findMany: vi.fn().mockResolvedValue([])}} as unknown as PrismaService;
    const service = new TraceabilityService(db);
    await writeFile(file, JSON.stringify({rows}));
    await expect(service.reviewData("p")).resolves.toMatchObject({requirementCoverage: 100,
        requirementCoverageDetails: {total: 54, covered: 30, uncovered: 0, nonRequirement: 24, applicable: 30}});
    rows[30].classification = "requirement";
    await writeFile(file, JSON.stringify({rows}));
    await expect(service.reviewData("p")).resolves.toMatchObject({requirementCoverage: 96.77,
        requirementCoverageDetails: {total: 54, covered: 30, uncovered: 1, nonRequirement: 23, applicable: 31}});
    rows[30].classification = "non_requirement";
    await writeFile(file, JSON.stringify({rows}));
    await expect(service.reviewData("p")).resolves.toMatchObject({requirementCoverage: 100});
});
