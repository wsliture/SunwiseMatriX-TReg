import type {Phase2Chapter} from "./api";

type Status = "已覆盖" | "未覆盖" | "非需求" | "统计范围外";
type Entry = {sourceRef: string; sectionNumber: string; sectionTitle: string; status: Status};
function coverageEntries(chapters: Phase2Chapter[]) {
    const entries = new Map<string, Entry>();
    for (const chapter of chapters) for (const block of chapter.blocks) {
        block.coverageRows?.forEach((row, index) => {
            const cells = block.rows?.[index];
            if (!cells) return;
            entries.set(row.sourceRef, {sourceRef: row.sourceRef, sectionNumber: cells[1], sectionTitle: cells[2],
                status: row.targetIds.length ? "已覆盖" : cells[3] === "未覆盖" ? "未覆盖" : "非需求"});
        });
    }
    return entries;
}

export function coverageRevisionDiff(before: Phase2Chapter[], after: Phase2Chapter[]) {
    const left = coverageEntries(before), right = coverageEntries(after);
    return [...new Set([...left.keys(), ...right.keys()])].flatMap(ref => {
        const old = left.get(ref), next = right.get(ref);
        const beforeStatus: Status = old?.status ?? "统计范围外", afterStatus: Status = next?.status ?? "统计范围外";
        return beforeStatus === afterStatus ? [] : [{...(next || old)!, beforeStatus, afterStatus}];
    });
}
