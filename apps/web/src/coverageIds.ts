export function groupConsecutiveCoverageIds(ids: readonly string[]) {
    const groups: {label: string; ids: string[]}[] = [];
    for (const id of ids) {
        const group = groups.at(-1);
        const previous = group?.ids.at(-1)?.match(/^(.*-)(\d+)$/u);
        const current = id.match(/^(.*-)(\d+)$/u);
        if (group && previous && current && previous[1] === current[1] &&
            previous[2].length === current[2].length && BigInt(current[2]) === BigInt(previous[2]) + 1n) {
            group.ids.push(id);
            group.label = `${group.ids[0]}~${current[2]}`;
        } else {
            groups.push({label: id, ids: [id]});
        }
    }
    return groups
}
