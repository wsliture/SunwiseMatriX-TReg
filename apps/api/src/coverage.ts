import type {DocumentNode, TestRequirementNode} from "@prisma/client";

export type TraceRow = {
    source_ref: string;
    test_requirement_ids: string[];
    document_name?: string;
    section_number?: string;
    section_title?: string;
    classification?: "requirement" | "non_requirement";
    coverage_status?: "covered" | "uncovered" | "non_requirement";
};

export function buildCoverage(rows: TraceRow[], documents: {
    id: string; name: string; nodes: Pick<DocumentNode, "id" | "sourceRef" | "number" | "title">[]
}[], requirements: (Pick<TestRequirementNode, "nodeType" | "businessId"> & Partial<Pick<TestRequirementNode, "artifact" | "content">>)[]) {
    const indexed = new Set(requirements.filter(node => node.nodeType === "requirement").map(node => node.businessId));
    for (const node of requirements) {
        if (node.artifact !== "hardware-interface-model.json" || node.nodeType !== "section") continue;
        const content = node.content as {interface_id?: unknown} | null;
        if (typeof content?.interface_id === "string") indexed.add(content.interface_id);
    }
    const sources = new Map(documents.flatMap(doc => doc.nodes.map(node => [node.sourceRef, {doc, node}] as const)));
    // Keep the Matrix callback's denominator and merge direct links across duplicate rows.
    const refs = new Map<string, {row: TraceRow; ids: Set<string>; required: boolean}>();
    for (const row of rows) {
        const entry = refs.get(row.source_ref) ?? {row, ids: new Set<string>(), required: false};
        // Invalid or stale identifiers are coverage gaps, never silently excluded.
        entry.required ||= row.classification === "requirement" || row.coverage_status === "uncovered" ||
            row.coverage_status === "covered" || row.test_requirement_ids.length > 0;
        for (const id of row.test_requirement_ids) if (indexed.has(id)) entry.ids.add(id);
        refs.set(row.source_ref, entry);
    }
    const items = Array.from(refs, ([sourceRef, {row, ids, required}]) => {
        const source = sources.get(sourceRef);
        return {
            sourceRef, documentId: source?.doc.id ?? null, sourceNodeId: source?.node.id ?? null,
            documentName: source?.doc.name || row.document_name || "未知源文档",
            sectionNumber: source?.node.number || row.section_number || "",
            sectionTitle: source?.node.title || row.section_title || sourceRef,
            covered: ids.size > 0, requirementIds: [...ids],
            coverageStatus: ids.size > 0 ? "covered" as const : required ? "uncovered" as const : "non_requirement" as const
        };
    });
    const total = items.length, covered = items.filter(item => item.covered).length;
    const uncovered = items.filter(item => item.coverageStatus === "uncovered").length;
    const nonRequirement = total - covered - uncovered;
    return {total, covered, uncovered, nonRequirement, applicable: covered + uncovered, items};
}
