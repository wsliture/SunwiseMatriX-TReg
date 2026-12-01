import {mkdtemp, mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import type {Pool} from "pg";
import {expect, it, vi} from "vitest";
import {syncDatasetSearchUrl} from "../src/dataset-config.js";

it("syncs the system Dataset URL only for enabled projects and preserves JSONC settings", async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), "matrix-dataset-config-"));
    const configFile = path.join(workspace, ".matrix", "config", "matrix.jsonc");
    let value = "https://dataset.example/prefix/api/v1/search";
    const query = vi.fn(async () => ({rows: [{value}]}));
    const db = {query} as unknown as Pool;
    try {
        await syncDatasetSearchUrl(db, workspace);
        await mkdir(path.dirname(configFile), {recursive: true});
        await writeFile(configFile, '{\n  // 保留说明\n  "dataset_search": {"enabled": false},\n  "phase6_worker_concurrency": 2,\n}');
        await syncDatasetSearchUrl(db, workspace);
        expect(query).not.toHaveBeenCalled();
        await writeFile(configFile, (await readFile(configFile, "utf8")).replace("false", "true"));
        await syncDatasetSearchUrl(db, workspace);
        let config = await readFile(configFile, "utf8");
        expect(query).toHaveBeenCalledWith(expect.any(String), ["datasetSearchUrl"]);
        expect(config).toContain(value);
        expect(config).toContain("// 保留说明");
        expect(config).toContain('"phase6_worker_concurrency": 2');
        value = "";
        await syncDatasetSearchUrl(db, workspace);
        config = await readFile(configFile, "utf8");
        expect(config).not.toContain('"url"');
        expect(config).toContain('"enabled": true');
    } finally {
        await rm(workspace, {recursive: true, force: true});
    }
});
