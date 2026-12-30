import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import JSZip from "jszip";
import {tmpdir} from "node:os";
import path from "node:path";
import {describe, expect, it, vi} from "vitest";
import {indexProject, planReviewNodeMigrations, projectScopedStableId} from "../src/indexing.js";

describe("project-scoped deterministic database ids", () => {
    it("is stable within a project and unique across projects", () => {
        const first = projectScopedStableId("trn", "project-a", "TR-XN-001");
        expect(projectScopedStableId("trn", "project-a", "TR-XN-001")).toBe(first);
        expect(projectScopedStableId("trn", "project-b", "TR-XN-001")).not.toBe(first);
    });

    it("keeps node and trace-link namespaces separate", () => {
        expect(projectScopedStableId("trn", "project-a", "same-business-key"))
            .not.toBe(projectScopedStableId("tl", "project-a", "same-business-key"));
    });
});

describe("review node migration planning", () => {
    it("moves reviews to the new project-scoped id by businessId", () => {
        expect(planReviewNodeMigrations(
            [{id: "legacy-global-id", businessId: "TR-XN-001", reviewCount: 2}],
            [{id: "project-scoped-id", businessId: "TR-XN-001"}],
        )).toEqual({
            updates: [{businessId: "TR-XN-001", nextBusinessId: "TR-XN-001", previousId: "legacy-global-id", nextId: "project-scoped-id"}],
            unmatched: [],
        });
    });

    it("moves reviews when a functional requirement is renumbered", () => {
        expect(planReviewNodeMigrations(
            [{id: "old-node", businessId: "TR-GN-X-001", reviewCount: 3}],
            [{id: "new-node", businessId: "TR-GN-X-012"}],
            [{from: "TR-GN-X-001", to: "TR-GN-X-012"}],
        )).toEqual({
            updates: [{businessId: "TR-GN-X-001", nextBusinessId: "TR-GN-X-012", previousId: "old-node", nextId: "new-node"}],
            unmatched: [],
        })
    });

    it("does not rewrite stable ids and reports only reviewed unmatched nodes", () => {
        expect(planReviewNodeMigrations(
            [
                {id: "stable-id", businessId: "kept", reviewCount: 1},
                {id: "removed-reviewed", businessId: "removed-reviewed", reviewCount: "1"},
                {id: "removed-unreviewed", businessId: "removed-unreviewed", reviewCount: 0},
            ],
            [{id: "stable-id", businessId: "kept"}],
        )).toEqual({
            updates: [],
            unmatched: [{id: "removed-reviewed", businessId: "removed-reviewed", reviewCount: "1"}],
        });
    });
});

describe("project indexing transaction", () => {
    it("keeps repeated outline titles at their source paragraphs before and after generation", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "matrix-outline-"));
        const workspace = path.join(root, "workspace");
        const data = path.join(workspace, ".matrix", "data");
        const nodes: unknown[][] = [];
        const db = {connect: async () => ({
            query: async (sql: string, values: unknown[] = []) => {
                if (sql.startsWith('insert into "DocumentNode"')) nodes.push(values);
                return {rowCount: 1, rows: []};
            },
            release: () => undefined,
        })};
        const toc = [
            {segment_id: "SRS-001", title: "重复", level: 1, paragraph_index: 1, inferred_number: true},
            {segment_id: "SRS-1.1", title: "重复", level: 9, paragraph_index: 3, section_path_ids: ["SRS-001", "SRS-1.1"]},
        ];
        const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({toc}));
        try {
            await mkdir(data, {recursive: true});
            const file = path.join(workspace, "sample.docx");
            const zip = new JSZip();
            zip.file("word/document.xml", "<w:document><w:body><w:p/><w:p><w:r><w:t>重复</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>重复</w:t></w:r></w:p></w:body></w:document>");
            await writeFile(file, await zip.generateAsync({type: "nodebuffer"}));
            await indexProject(db as any, "project", workspace, [], {initialImport: true});
            const tocPath = path.join(data, "toc.json");
            await writeFile(tocPath, JSON.stringify({toc}));
            await writeFile(path.join(data, "source-artifacts.json"), JSON.stringify({primary_document: {path: file, toc_path: tocPath}}));
            await indexProject(db as any, "project", workspace);
            expect(request).toHaveBeenCalledOnce();
            expect(nodes.map(node => node[9])).toEqual([1, 3, 1, 3]);
            expect(nodes[0][3]).toBeNull();
            expect(nodes[1][7]).toBe(nodes[0][0]);
            expect(nodes[3][7]).toBe(nodes[2][0]);
            expect(nodes[3][0]).toBe(nodes[1][0]);
            expect(nodes[3][2]).toBe("primary::SRS-1.1");
        } finally {
            request.mockRestore();
            await rm(root, {recursive: true, force: true});
        }
    });

    it("anchors a numbered heading after a parent paragraph that mentions its title", async () => {
        const temporaryRoot = await mkdtemp(path.join(tmpdir(), "matrix-heading-"));
        const workspace = path.join(temporaryRoot, "workspace");
        const nodes: unknown[][] = [];
        const client = {
            query: async (sql: string, values: unknown[] = []) => {
                if (sql.startsWith('insert into "DocumentNode"')) nodes.push(values);
                return {rowCount: 1, rows: []};
            },
            release: () => undefined,
        };
        try {
            const data = path.join(workspace, ".matrix", "data");
            await mkdir(data, {recursive: true});
            const tocPath = path.join(data, "toc.json");
            const file = path.join(workspace, "source.docx");
            await writeFile(path.join(data, "source-artifacts.json"),
                JSON.stringify({primary_document: {path: file, toc_path: tocPath}}));
            await writeFile(tocPath, JSON.stringify({toc: [
                {segment_id: "SRS-3.2.1", level: 3, title: "初始化功能"},
                {segment_id: "SRS-3.2.1.1", level: 4, title: "80C32 __控制器初始化"},
                {segment_id: "SRS-C", level: 1, title: "遥测参数处理公式说明"},
            ]}));
            const zip = new JSZip();
            zip.file("word/document.xml", `<w:document><w:body>
                <w:p><w:r><w:t>3.2.1 初始化功能</w:t></w:r></w:p>
                <w:p><w:r><w:t>初始化功能包括：80C32 控制器初始化、端口初始化等。</w:t></w:r></w:p>
                <w:p><w:r><w:t>3.2.1.1 80C32 控制器初始化</w:t></w:r></w:p>
                <w:p><w:r><w:rPr><w:rStyle w:val="11"/></w:rPr><w:t>3.2.1.2 上行数据块处理</w:t></w:r><w:r><w:t>上行参数数据块分为两种：</w:t></w:r></w:p>
                <w:p><w:r><w:t>附件 C    遥测参数处理公式说明</w:t></w:r></w:p>
            </w:body></w:document>`);
            zip.file("word/styles.xml", '<w:styles><w:style w:type="character" w:styleId="11"><w:name w:val="标题 4 Char"/></w:style></w:styles>');
            await writeFile(file, await zip.generateAsync({type: "nodebuffer"}));
            await indexProject({connect: async () => client} as any, "project-a", workspace);
            expect(nodes[1]?.[5]).toBe("3.2.1.1 80C32 控制器初始化");
            expect(nodes[1]?.[9]).toBe(2);
            expect(nodes[2]?.[9]).toBe(3);
            expect(nodes[2]?.slice(2, 8)).toEqual([
                "primary::SRS-3.2.1.2", "3.2.1.2", "上行数据块处理", "3.2.1.2 上行数据块处理", 4, nodes[0]?.[0],
            ]);
            expect(nodes[3]?.[9]).toBe(4);
        } finally {
            await rm(temporaryRoot, {recursive: true, force: true});
        }
    });

    it("locks the project row before replacing index data", async () => {
        const temporaryRoot = await mkdtemp(path.join(tmpdir(), "matrix-indexing-"));
        const queries: string[] = [];
        const client = {
            query: async (sql: string) => {
                queries.push(sql);
                if (sql.includes('from "Project"')) return {rowCount: 1, rows: [{id: "project-a"}]};
                return {rowCount: 0, rows: []}
            },
            release: () => undefined,
        };
        try {
            const workspace = path.join(temporaryRoot, "workspace");
            await mkdir(workspace);
            await indexProject({connect: async () => client} as any, "project-a", workspace);
        } finally {
            await rm(temporaryRoot, {recursive: true, force: true})
        }
        expect(queries[0]).toBe("begin");
        const lockIndex = queries.findIndex(sql => sql.includes('from "Project"') && sql.includes("for update"));
        const firstDeleteIndex = queries.findIndex(sql => sql.startsWith("delete from"));
        expect(lockIndex).toBeGreaterThan(0);
        expect(firstDeleteIndex).toBeGreaterThan(lockIndex);
        expect(queries.at(-1)).toBe("commit");
    });
});
