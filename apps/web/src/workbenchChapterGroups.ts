import type {Phase2Block, Phase2Chapter} from "./api";

export function workbenchChapterGroups(chapter: Phase2Chapter) {
    const numberedHeading = (block: Phase2Block) => block.type === "heading"
        ? block.text?.match(/^(\d+(?:\.\d+)*)\s/)?.[1]
        : undefined;
    const numbered = chapter.blocks.map(numberedHeading);
    if (chapter.number === "3.1" && numbered[0] === "3" && numbered[1] === "3.1") {
        return [{start: 0, end: 1, card: false}, {start: 1, end: chapter.blocks.length, card: true}]
    }
    const groups: {start: number; end: number; card: boolean}[] = [];
    if (/^4\.\d+$/.test(chapter.number)) {
        const prefix = chapter.number + ".";
        const starts = numbered.flatMap((number, index) =>
            number?.startsWith(prefix) && /^\d+$/.test(number.slice(prefix.length)) &&
            !/\s测试要求\s*$/.test(chapter.blocks[index].text || "") ? [index] : []);
        if (starts.length) {
            if (starts[0] > 0) groups.push({start: 0, end: starts[0], card: false});
            starts.forEach((start, index) => groups.push({
                start, end: starts[index + 1] ?? chapter.blocks.length, card: true
            }));
            return groups
        }
    }
    return [{start: 0, end: chapter.blocks.length, card: true}]
}
