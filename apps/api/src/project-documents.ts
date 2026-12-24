import {BadRequestException, NotFoundException} from "@nestjs/common";
import {createHash, randomUUID} from "node:crypto";
import {createWriteStream} from "node:fs";
import {copyFile, mkdir, readFile, readdir, realpath, rm, stat, writeFile} from "node:fs/promises";
import path from "node:path";
import {pipeline} from "node:stream/promises";
import unzipper from "unzipper";
import {safeExtract} from "./archive.js";

const ttl = 24 * 60 * 60 * 1000;
const root = () => path.resolve(process.env.PROJECTS_ROOT || "/data/projects");
export const projectDirectory = (id: string) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new BadRequestException("项目路径不合法");
    return path.join(root(), id);
};
const ownerDirectory = (userId: string) => path.join(root(), ".project-uploads", createHash("sha256").update(userId).digest("hex"));
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
export function documentName(value: unknown): string {
    if (typeof value !== "string" || !value.toLowerCase().endsWith(".docx") || /[\\/:\x00-\x1f]/.test(value) || /[. ]$/.test(value) || value.length > 240 || value.startsWith("~$"))
        throw new BadRequestException("无效的 DOCX 文件名");
    return value;
}
export async function sourceFiles(directory: string): Promise<{name: string; file: string; relative: string}[]> {
    const result: {name: string; file: string; relative: string}[] = [];
    const walk = async (dir: string) => {
        for (const entry of await readdir(dir, {withFileTypes: true})) {
            if ([".matrix", "node_modules"].includes(entry.name)) continue;
            const file = path.join(dir, entry.name);
            if (entry.isSymbolicLink()) continue;
            if (entry.isDirectory()) await walk(file);
            else if (entry.isFile() && entry.name.toLowerCase().endsWith(".docx") && !entry.name.startsWith("~$"))
                result.push({name: entry.name, file, relative: path.relative(directory, file).replaceAll("\\", "/")});
        }
    };
    await walk(directory);
    return result.sort((a, b) => a.relative.localeCompare(b.relative));
}
async function checkDocx(file: string) {
    try {
        const zip = await unzipper.Open.file(file);
        const entries = zip.files;
        if (!entries.some(x => x.path === "[Content_Types].xml") || !entries.some(x => x.path === "word/document.xml")) throw new Error();
        if (entries.length > +(process.env.MAX_ARCHIVE_FILES || 10000) || entries.reduce((n, x) => n + x.uncompressedSize, 0) > +(process.env.MAX_EXTRACTED_BYTES || 5368709120)) throw new Error();
    } catch { throw new BadRequestException("文件不是有效的 DOCX 文档或超出解压限制"); }
}
type StagedDocument = {id: string; name: string; relative: string};
export async function stageDocuments(request: any, userId: string) {
    const file = await request.file();
    if (!file || !/\.(docx|zip)$/i.test(file.filename)) throw new BadRequestException("请选择 DOCX 或 ZIP 文件");
    const owner = ownerDirectory(userId);
    await mkdir(owner, {recursive: true});
    // Remove expired staging sessions from this user's directory only.
    for (const entry of await readdir(owner, {withFileTypes: true})) {
        if (!entry.isDirectory() || !isUuid(entry.name)) continue;
        const dir = path.join(owner, entry.name);
        try { if (Date.now() - (await stat(dir)).mtimeMs > ttl) await rm(dir, {recursive: true, force: true}); } catch {}
    }
    const token = randomUUID(), dir = path.join(owner, token), extracted = path.join(dir, "files");
    await mkdir(extracted, {recursive: true});
    try {
        if (/\.zip$/i.test(file.filename)) {
            const archive = path.join(dir, "upload.zip");
            await pipeline(file.file, createWriteStream(archive, {flags: "wx"}));
            await safeExtract(archive, extracted, {docxOnly: true, skipOtherFiles: true});
            await rm(archive);
        } else await pipeline(file.file, createWriteStream(path.join(extracted, documentName(file.filename)), {flags: "wx"}));
        if (file.file.truncated) throw new BadRequestException("上传文件超出大小限制");
        const files = await sourceFiles(extracted);
        if (!files.length) throw new BadRequestException("没有可用的 DOCX 文档");
        const documents: StagedDocument[] = [];
        for (const item of files) {
            await checkDocx(item.file);
            documents.push({id: randomUUID(), name: documentName(item.name), relative: item.relative});
        }
        await writeFile(path.join(dir, "manifest.json"), JSON.stringify(documents));
        return {token, documents};
    } catch (error) { await rm(dir, {recursive: true, force: true}); throw error; }
}
export type DocumentSelection = {existing?: string; token?: string; id?: string};
export function parseSelection(value: unknown): DocumentSelection[] {
    if (!Array.isArray(value) || !value.length || value.length > +(process.env.MAX_ARCHIVE_FILES || 10000)) throw new BadRequestException("至少保留一个 DOCX 文档，且不得超过文件数量限制");
    return value.map(item => {
        if (item && typeof item.existing === "string" && !item.token && !item.id) return {existing: item.existing};
        if (item && isUuid(item.token) && isUuid(item.id) && !item.existing) return {token: item.token, id: item.id};
        throw new BadRequestException("文档选项无效");
    });
}
export async function materializeDocuments(userId: string, selection: DocumentSelection[], target: string, previous?: string) {
    const existing = new Map(previous ? (await sourceFiles(previous)).map(item => [item.relative, item]) : []);
    const seen = new Set<string>(), manifests = new Map<string, StagedDocument[]>();
    let total = 0;
    await mkdir(target, {recursive: true});
    for (const item of selection) {
        let file: string, name: string;
        if (item.existing !== undefined) {
            const old = existing.get(item.existing);
            if (!old) throw new BadRequestException("源文档已变化，请刷新后重试");
            ({file, name} = old);
        } else {
            const token = item.token!, dir = path.join(ownerDirectory(userId), token);
            let manifest = manifests.get(token);
            if (!manifest) {
                try {
                    if (Date.now() - (await stat(dir)).mtimeMs > ttl) throw new Error();
                    manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")) as StagedDocument[];
                    manifests.set(token, manifest);
                } catch { throw new NotFoundException("暂存文件已过期，请重新上传"); }
            }
            const entry = manifest.find(doc => doc.id === item.id);
            if (!entry) throw new BadRequestException("暂存文件不存在");
            const base = await realpath(path.join(dir, "files"));
            file = await realpath(path.resolve(base, entry.relative));
            if (!file.startsWith(base + path.sep)) throw new BadRequestException("暂存文件路径非法");
            name = entry.name;
        }
        name = documentName(name);
        const key = name.normalize("NFC").toLowerCase();
        if (seen.has(key)) throw new BadRequestException("存在同名 DOCX 文件：" + name);
        seen.add(key);
        total += (await stat(file)).size;
        if (total > +(process.env.MAX_EXTRACTED_BYTES || 5368709120)) throw new BadRequestException("项目文件总大小超出限制");
        await copyFile(file, path.join(target, name));
    }
}
export async function discardStage(userId: string, token: string) {
    if (!isUuid(token)) throw new BadRequestException("无效的暂存标识");
    await rm(path.join(ownerDirectory(userId), token), {recursive: true, force: true});
}
