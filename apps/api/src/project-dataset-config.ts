import {mkdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";
import {applyEdits, modify, parse, type ParseError} from "jsonc-parser";

export async function configureProjectDatasetSearch(workspace: string, enabled: boolean) {
    const target = path.join(workspace, ".matrix", "config", "matrix.jsonc");
    const raw = await readFile(target, "utf8").catch(error => {
        if (error.code === "ENOENT") return "{}\n";
        throw error;
    });
    const errors: ParseError[] = [];
    const parsed = parse(raw, errors, {allowTrailingComma: true});
    if (errors.length || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Matrix 项目配置格式无效");
    }
    const formattingOptions = {insertSpaces: true, tabSize: 2};
    const updated = applyEdits(raw, modify(raw, ["dataset_search", "enabled"], enabled, {formattingOptions}));
    await mkdir(path.dirname(target), {recursive: true});
    await writeFile(target, updated, "utf8");
}
