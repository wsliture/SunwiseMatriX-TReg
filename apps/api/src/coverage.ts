import type {DocumentNode, TestRequirementNode} from "@prisma/client";

export type TraceRow = {
    source_ref: string;
    test_requirement_ids: string[];
    document_name?: string;
    section_number?: string;
    section_title?: string;
};

export function buildCoverage(rows: TraceRow[], documents: {
    id: string; name: string; nodes: Pick<DocumentNode, "id" | "sourceRef" | "number" | "title">[]
}[], requirements: Pick<TestRequirementNode, "nodeType" | "businessId">[]) {
    const indexed = new Set(requirements.filter(node => node.nodeType === "requirement").map(node => node.businessId));
    const sources = new Map(documents.flatMap(doc => doc.nodes.map(node => [node.sourceRef, {doc, node}] as const)));
    // Keep the Matrix callback's denominator and merge direct links across duplicate rows.
    const refs = new Map<string, {row: TraceRow; ids: Set<string>}>();
    for (const row of rows) {
        const entry = refs.get(row.source_ref) ?? {row, ids: new Set<string>()};
        for (const id of row.test_requirement_ids) if (indexed.has(id)) entry.ids.add(id);
        refs.set(row.source_ref, entry);
    }
    const items = Array.from(refs, ([sourceRef, {row, ids}]) => {
        const source = sources.get(sourceRef);
        return {
            sourceRef, documentId: source?.doc.id ?? null, sourceNodeId: source?.node.id ?? null,
            documentName: source?.doc.name || row.document_name || "未知源文档",
            sectionNumber: source?.node.number || row.section_number || "",
            sectionTitle: source?.node.title || row.section_title || sourceRef,
            covered: ids.size > 0, requirementIds: [...ids]
        };
    });
    const total = items.length, covered = items.filter(item => item.covered).length;
    return {total, covered, uncovered: total - covered, items};
}
