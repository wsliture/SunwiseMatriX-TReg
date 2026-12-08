import type {Phase2Chapter, RequirementRevision} from "./api";

export function revisionName(revision?: RequirementRevision) {
    return revision?.versionName
        || (revision?.kind === "MIGRATED_BASELINE" ? "迁移基线" : revision?.kind === "GENERATED_BASELINE" ? "初始基线" : "")
}

export function revisionTitle(revision?: RequirementRevision) {
    return revision ? `${revision.versionLabel}${revisionName(revision) ? ` · ${revisionName(revision)}` : ""}` : ""
}

export function revisionTime(revision?: RequirementRevision, seconds = false) {
    const value = revision?.publishedAt || revision?.createdAt;
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const two = (part: number) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}${seconds ? `:${two(date.getSeconds())}` : ""}`
}

export function newerRevisionId(left?: RequirementRevision, right?: RequirementRevision) {
    if (!left || !right || left.id === right.id) return undefined;
    const time = (revision: RequirementRevision) => Date.parse(revision.publishedAt || revision.createdAt || "");
    const difference = (time(left) - time(right)) || left.sequence - right.sequence;
    return difference >= 0 ? left.id : right.id
}

export function countRevisionRequirements(chapters: Phase2Chapter[]) {
    const ids = new Set<string>();
    for (const chapter of chapters) for (const block of chapter.blocks) {
        if (block.requirementKey) ids.add(block.anchorId || block.requirementKey);
        block.rowRequirementKeys?.forEach((key, index) => {
            if (key) ids.add(block.rowAnchorIds?.[index] || key)
        });
    }
    return ids.size
}
