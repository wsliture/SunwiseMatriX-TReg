export const normalizeSourceHeading = (value: string) => value.replace(/\s+/g, "").toLowerCase();

export function matchesSourceHeading(text: string, title: string): boolean {
    const actual = normalizeSourceHeading(text);
    const expected = normalizeSourceHeading(title);
    return actual === expected || actual === expected.replace(/_{2,}/g, "");
}

export function matchesNumberedSourceHeading(text: string, title: string, number?: string): boolean {
    if (!number) return false;
    return matchesSourceHeading(text, number + title) ||
        (/^[a-z]$/i.test(number) && matchesSourceHeading(text.trimStart().replace(/^(附件|附录|appendix)/i, ""), number + title));
}

export function isSourcePreamble(node: {sourceRef: string; number?: string}): boolean {
    return node.number === "PREAMBLE" || node.sourceRef.endsWith("::SRS-PREAMBLE");
}
