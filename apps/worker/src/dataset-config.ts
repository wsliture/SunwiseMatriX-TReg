import {randomUUID} from "node:crypto";
import {readFile, rename, rm, writeFile} from "node:fs/promises";
import path from "node:path";
import {applyEdits, modify, parse, type ParseError} from "jsonc-parser";
import type {Pool} from "pg";

export async function syncDatasetSearchUrl(db: Pool, workspace: string) {
    const target = path.join(workspace, ".matrix", "config", "matrix.jsonc");
    const raw = await readFile(target, "utf8").catch(error => {
        if (error.code === "ENOENT") return undefined;
        throw error;
    });
    if (raw === undefined) return;
    const errors: ParseError[] = [];
    const config = parse(raw, errors, {allowTrailingComma: true});
    if (errors.length || config?.dataset_search?.enabled !== true) return;
    const result = await db.query<{value: string}>('select value from "SystemSetting" where key=$1', ["datasetSearchUrl"]);
    const url = result.rows[0]?.value || undefined;
    if (url === config.dataset_search.url) return;
    const next = applyEdits(raw, modify(raw, ["dataset_search", "url"], url, {
        formattingOptions: {insertSpaces: true, tabSize: 2},
    }));
    const temporary = target + "." + randomUUID() + ".tmp";
    try {
        await writeFile(temporary, next, "utf8");
        await rename(temporary, target);
    } finally {
        await rm(temporary, {force: true});
    }
}
