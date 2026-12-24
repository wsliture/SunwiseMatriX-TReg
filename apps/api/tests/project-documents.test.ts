import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {Readable} from "node:stream";
import PizZip from "pizzip";
import {discardStage, materializeDocuments, parseSelection, sourceFiles, stageDocuments} from "../src/project-documents.js";

const docx = () => {
    const zip = new PizZip();
    zip.file("[Content_Types].xml", "<Types/>");
    zip.file("word/document.xml", "<document/>");
    return zip.generate({type: "nodebuffer"});
};
const upload = (filename: string, data: Buffer) => ({file: async () => ({filename, file: Readable.from([data])})});
let root: string;
beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "treg-documents-"));
    vi.stubEnv("PROJECTS_ROOT", root);
});
afterEach(async () => {vi.unstubAllEnvs(); await rm(root, {recursive: true, force: true});});

describe("project source documents", () => {
    it("expands DOCX files from nested ZIP directories and combines successive uploads", async () => {
        const zip = new PizZip();
        zip.file("spec/one.docx", docx());
        zip.file("spec/sub/two.DOCX", docx());
        zip.file("readme.txt", "ignored");
        const first = await stageDocuments(upload("source.zip", zip.generate({type: "nodebuffer"})), "alice");
        const second = await stageDocuments(upload("three.docx", docx()), "alice");
        expect(first.documents.map(d => d.name).sort()).toEqual(["one.docx", "two.DOCX"]);
        const selection = parseSelection([{token: first.token, id: first.documents.find(d => d.name === "one.docx")!.id},
            {token: second.token, id: second.documents[0].id}]);
        const target = path.join(root, "v1");
        await materializeDocuments("alice", selection, target);
        expect((await sourceFiles(target)).map(f => f.name)).toEqual(["one.docx", "three.docx"]);
        const next = path.join(root, "v2");
        await materializeDocuments("alice", parseSelection([{existing: "three.docx"}]), next, target);
        expect((await sourceFiles(next)).map(f => f.name)).toEqual(["three.docx"]);
        expect(new PizZip(await readFile(path.join(target, "one.docx"))).file("word/document.xml")?.asText()).toBe("<document/>");
    });
    it("rejects another user's staged file and duplicate file names", async () => {
        const a = await stageDocuments(upload("spec.docx", docx()), "alice");
        const b = await stageDocuments(upload("SPEC.DOCX", docx()), "alice");
        const choice = {token: a.token, id: a.documents[0].id};
        await expect(materializeDocuments("bob", [choice], path.join(root, "bob"))).rejects.toThrow();
        await expect(materializeDocuments("alice", [choice, {token: b.token, id: b.documents[0].id}], path.join(root, "duplicate"))).rejects.toThrow();
        await discardStage("alice", a.token);
        await expect(materializeDocuments("alice", [choice], path.join(root, "expired"))).rejects.toThrow();
    });
    it("rejects invalid DOCX and empty selections", async () => {
        await expect(stageDocuments(upload("bad.docx", Buffer.from("text")), "alice")).rejects.toThrow();
        expect(() => parseSelection([])).toThrow();
        expect(() => parseSelection([{token: "../bad", id: "bad"}])).toThrow();
    });
});
