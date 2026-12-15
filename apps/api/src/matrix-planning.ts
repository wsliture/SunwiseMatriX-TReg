import {BadGatewayException, BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Headers, HttpCode, NotFoundException, Post, Query, Res, SetMetadata, ServiceUnavailableException} from "@nestjs/common";
import type {FastifyReply} from "fastify";
import {Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {mkdir, open, realpath, rm, stat, writeFile} from "node:fs/promises";
import path from "node:path";
import {safeExtract} from "./archive.js";
import {findProjectRoot, REQUIRED} from "./projects.js";
import {PrismaService} from "./prisma.js";
import {RunsService} from "./runs.js";
import {docxFingerprint} from "./matrix-input.js";
import {MATRIX_ENDPOINT, normalizeMatrixAddress} from "./matrix-settings.js";

const fields = ["toolId", "runId", "projectId", "projectName", "projectVersion", "langType",
    "sessionId", "codePackageBase64", "docPackageBase64"] as const;
type StartRequest = Record<typeof fields[number], string>;

function envelope(result: {accepted: boolean; jumpUrl?: string; reason?: string; field?: string}) {
    return {success: true, message: "", code: 200, result};
}

function reviewPath(projectId: string) {
    return `/projects/${encodeURIComponent(projectId)}/review`;
}

function accepted(projectId: string) {
    return envelope({accepted: true, jumpUrl: reviewPath(projectId)});
}

function reject(field: string, reason: string) {
    return envelope({accepted: false, field, reason});
}

async function fingerprintPastUpload(archive: string, target: string) {
    try {
        await safeExtract(archive, target, {docxOnly: true, skipOtherFiles: true});
        return await docxFingerprint(target);
    } catch {
        return null;
    }
}

@Controller()
@SetMetadata(MATRIX_ENDPOINT, true)
export class MatrixPlanningController {
    constructor(private db: PrismaService, private runs: RunsService) {}

    @Get("requirement-download")
    async downloadRequirement(@Query() query: Record<string, unknown>, @Res() reply: FastifyReply) {
        reply.header("Cache-Control", "no-store");
        const fail = (code: number, message: string) =>
            reply.code(code).send({success: false, code, message, result: null});
        const valid = (value: unknown): value is string =>
            typeof value === "string" && !!value.trim() && !value.includes("\0");
        const {runId, projectId, sessionId} = query;
        if (!valid(runId)) return fail(400, "缺少或无效的 runId");
        if (!valid(projectId)) return fail(400, "缺少或无效的 projectId");
        if (sessionId !== undefined && !valid(sessionId)) return fail(400, "无效的 sessionId");

        const missing = () => fail(404, "未找到该 run 的需求文档");
        try {
            const mapping = await this.db.matrixPlanningRun.findUnique({
                where: {toolId_runId: {toolId: "planning", runId}},
                select: {externalProjectId: true, projectId: true, phase2RunId: true}
            });
            if (!mapping || mapping.externalProjectId !== projectId) return fail(404, "未找到该项目的 run");
            const run = await this.db.phase2Run.findFirst({
                where: {id: mapping.phase2RunId, projectId: mapping.projectId, status: "SUCCEEDED", project: {source: "MATRIX"}},
                select: {project: {select: {workspacePath: true}}}
            });
            if (!run) return fail(404, "未找到成功完成的 run");

            // 每次查询最新发布版本，避免读取编辑中的工作区文件。
            const revision = await this.db.requirementRevision.findFirst({
                where: {projectId: mapping.projectId, status: "PUBLISHED"},
                orderBy: {sequence: "desc"},
                select: {id: true, storagePath: true}
            });
            if (!revision) return missing();
            const workspace = await realpath(run.project.workspacePath);
            const file = await realpath(path.join(revision.storagePath, "reports", "phase2-test-requirements.docx"));
            const expected = path.join(workspace, ".matrix", "history", "revisions", revision.id, "reports", "phase2-test-requirements.docx");
            if (file !== expected) return missing();
            const handle = await open(file, "r");
            const info = await handle.stat().catch(async error => {
                await handle.close();
                throw error;
            });
            if (!info.isFile() || !info.size) {
                await handle.close();
                return missing();
            }
            return reply.type("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
                .header("Content-Disposition", `attachment; filename="test-requirements.docx"; filename*=UTF-8''${encodeURIComponent("第三方测试需求.docx")}`)
                .send(handle.createReadStream());
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return missing();
            reply.log.error({err: error}, "下载测试需求文档失败");
            return fail(500, "下载测试需求文档失败");
        }
    }

    @Get("health")
    @Header("Cache-Control", "no-store")
    health() {
        return {status: "ok"};
    }

    private async iframeMatrixBase() {
        const setting = await this.db.systemSetting.findUnique({where: {key: "matrixCallbackBase"}});
        const base = normalizeMatrixAddress(setting?.value ?? "");
        if (!base) throw new ServiceUnavailableException("尚未配置 Matrix 对接地址");
        return base;
    }

    @Get("matrix/planning/iframe-config")
    @Header("Cache-Control", "no-store")
    async iframeConfig() {
        return {origin: new URL(await this.iframeMatrixBase()).origin};
    }

    @Post("matrix/planning/iframe-run")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    async iframeRun(@Body() body: {projectId?: unknown; runId?: unknown} | null) {
        if (typeof body?.projectId !== "string" || !body.projectId.trim() ||
            typeof body.runId !== "string" || !body.runId.trim()) {
            throw new BadRequestException("Matrix 项目 ID 和运行 ID 必须为非空字符串");
        }
        const mapping = await this.db.matrixPlanningRun.findUnique({
            where: {toolId_runId: {toolId: "planning", runId: body.runId}}
        });
        if (!mapping || mapping.externalProjectId !== body.projectId) throw new NotFoundException("未找到该 Matrix 项目的指定运行");
        const run = await this.db.phase2Run.findFirst({
            where: {id: mapping.phase2RunId, projectId: mapping.projectId, project: {source: "MATRIX"}},
            select: {id: true}
        });
        if (!run) throw new NotFoundException("未找到该 Matrix 项目的指定运行");
        return {projectId: mapping.projectId, runId: run.id};
    }

    @Post("matrix/planning/iframe-session")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    async iframeSession(@Body() body: {projectId?: unknown} | null, @Headers("x-access-token") token?: string) {
        if (typeof body?.projectId !== "string" || !body.projectId.trim()) {
            throw new BadRequestException("Matrix 项目 ID 必须为非空字符串");
        }
        if (typeof token !== "string" || !token.trim()) throw new ForbiddenException("缺少 Matrix 登录凭据");
        const base = await this.iframeMatrixBase();
        const response = await fetch(base + "/matrix/tools/sessions/start", {
            method: "POST",
            headers: {"Content-Type": "application/json", "X-Access-Token": token},
            body: JSON.stringify({projectId: body.projectId, toolId: "planning"}),
            signal: AbortSignal.timeout(15_000),
            redirect: "error"
        }).catch(() => { throw new BadGatewayException("未收到 Matrix 会话启动响应，请在 Matrix 中确认任务状态"); });
        const envelope = await response.json().catch(() => null);
        if ([401, 403].includes(response.status) || [401, 403].includes(envelope?.code)) {
            throw new ForbiddenException("Matrix 登录已失效或当前账号无权启动会话");
        }
        const result = envelope?.result;
        if (!response.ok || envelope?.success !== true || envelope.code !== 200 ||
            result?.projectId !== body.projectId || typeof result?.sessionId !== "string" || !result.sessionId.trim()) {
            throw new BadGatewayException("Matrix 未返回有效的会话信息");
        }
        return {projectId: result.projectId, sessionId: result.sessionId};
    }

    @Post("start")
    @HttpCode(200)
    async start(@Body() input: Partial<StartRequest> | null) {
        for (const field of fields) {
            if (typeof input?.[field] !== "string") return reject(field, `${field} 必须为字符串`);
        }
        const req = input as StartRequest;
        if (req.toolId !== "planning") return reject("toolId", "工具标识必须为 planning");
        for (const field of ["runId", "projectId", "sessionId", "projectName"] as const) {
            if (!req[field].trim() || req[field].includes("\0")) return reject(field, `${field} 必须为非空字符串`);
        }
        if (req.projectName.length > 100) return reject("projectName", "项目名称不能超过100个字符");
        if (req.projectVersion.length > 100 || req.projectVersion.includes("\0")) {
            return reject("projectVersion", "项目版本必须为不超过100个字符的有效文本");
        }
        if (!["", "C", "C++", "JAVA", "PYTHON", "VHDL", "Verilog"].includes(req.langType)) {
            return reject("langType", "不支持的代码语言");
        }
        const key = {toolId: req.toolId, runId: req.runId};
        const lookup = () => this.db.matrixPlanningRun.findUnique({where: {toolId_runId: key}});
        const existing = await lookup();
        if (existing) return accepted(existing.projectId);
        const encoded = req.docPackageBase64;
        const limit = +(process.env.MAX_ARCHIVE_BYTES || 1073741824);
        if (!encoded || encoded.length > Math.ceil(limit / 3) * 4 || encoded.length % 4 !== 0) {
            return reject("docPackageBase64", "文档包为空、超出大小限制或 Base64 格式无效");
        }
        const zip = Buffer.from(encoded, "base64");
        if (zip.length > limit || zip.toString("base64") !== encoded) {
            return reject("docPackageBase64", "文档包超出大小限制或 Base64 格式无效");
        }
        const id = randomUUID(), work = path.resolve(process.env.PROJECTS_ROOT || "/data/projects", id);
        const archive = path.join(work, "upload.zip"), source = path.join(work, "source");
        let committed = false;
        try {
            await mkdir(work, {recursive: true});
            await writeFile(archive, zip);
            try {
                await safeExtract(archive, source, {docxOnly: true, skipOtherFiles: true});
            } catch (error) {
                const message = error instanceof Error ? error.message : "未知错误";
                return reject("docPackageBase64", `文档包无法解压：${message}`);
            }
            const inputFingerprint = await docxFingerprint(source);
            const workspacePath = await findProjectRoot(source);
            const name = req.projectName.trim();
            const scope = {toolId: req.toolId, externalProjectId: req.projectId};
            const start = (projectName: string) => this.db.$transaction(async tx => {
                const lockKey = JSON.stringify([scope.toolId, scope.externalProjectId]);
                await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
                const duplicate = await tx.matrixPlanningRun.findUnique({where: {toolId_runId: key}});
                if (duplicate) return accepted(duplicate.projectId);

                const runs = await tx.phase2Run.findMany({where: {id: {in: (await tx.matrixPlanningRun.findMany({
                    where: scope, select: {phase2RunId: true}
                })).map(mapping => mapping.phase2RunId)}},
                orderBy: [{createdAt: "desc"}, {id: "desc"}]});
                if (runs.some(run => run.status === "QUEUED" || run.status === "RUNNING")) {
                    return envelope({accepted: false, reason: "同一 Matrix 项目已有生成任务正在排队或运行"});
                }
                const previous = runs[0];
                let resume = false;
                if (previous?.status === "CANCELLED") {
                    await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${previous.projectId} FOR UPDATE`;
                    const project = await tx.project.findUnique({where: {id: previous.projectId}});
                    const mapping = await tx.matrixPlanningRun.findUniqueOrThrow({where: {phase2RunId: previous.id}});
                    if (project) {
                        let stored = mapping.inputFingerprint;
                        if (!stored) {
                            const oldArchive = path.resolve(work, "..", project.id, "upload.zip");
                            const oldSource = path.join(work, "previous-source");
                            stored = await fingerprintPastUpload(oldArchive, oldSource);
                            await rm(oldSource, {recursive: true, force: true});
                            if (stored) await tx.matrixPlanningRun.update({
                                where: {phase2RunId: previous.id}, data: {inputFingerprint: stored}
                            });
                        }
                        const workspaceExists = await stat(project.workspacePath).then(info => info.isDirectory()).catch(() => false);
                        resume = stored === inputFingerprint && workspaceExists;
                        if (resume && (await tx.phase2Run.count({where: {
                            projectId: project.id, status: {in: ["QUEUED", "RUNNING"]}
                        }}) || await tx.phase2EditRun.count({where: {
                            projectId: project.id, status: {in: ["QUEUED", "RUNNING"]}
                        }}))) {
                            return envelope({accepted: false, reason: "原项目已有生成或编辑重建任务"});
                        }
                    }
                }

                const projectId = resume ? previous.projectId : id;
                if (resume) await tx.project.update({where: {id: projectId}, data: {status: "GENERATING"}});
                else await tx.project.create({data: {id, name: projectName, workspacePath, source: "MATRIX",
                    status: "GENERATING", missingArtifacts: REQUIRED}});
                const [clock] = await tx.$queryRaw<{now: Date}[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
                const createdAt = new Date(Math.max(clock.now.getTime(), (previous?.createdAt.getTime() ?? 0) + 1));
                const run = await tx.phase2Run.create({data: {projectId, autoRetry: true, createdAt,
                    ...(resume ? {currentStage: "resume_queued", progress: previous.progress,
                        ...(Array.isArray(previous.completedStages) ? {completedStages: previous.completedStages} : {})} : {})}});
                await tx.matrixPlanningRun.create({data: {...key, ...scope, projectId, phase2RunId: run.id, inputFingerprint,
                    externalProjectName: req.projectName, projectVersion: req.projectVersion,
                    langType: req.langType, sessionId: req.sessionId}});
                await tx.runEvent.create({data: {runId: run.id, type: resume ? "run.resumed" : "run.queued",
                    payload: resume ? {projectId, previousRunId: previous.id} : {projectId}}});
                return accepted(projectId);
            }, {maxWait: 30_000, timeout: 300_000});
            let response;
            try {
                response = await start(name);
            } catch (error) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
                const duplicate = await lookup();
                if (duplicate) return accepted(duplicate.projectId);
                response = await start(`${name.slice(0, 61)} (${id})`);
            }
            committed = response.result.jumpUrl === reviewPath(id);
            return response;
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                const duplicate = await lookup();
                if (duplicate) return accepted(duplicate.projectId);
            }
            throw error;
        } finally {
            if (!committed) await rm(work, {recursive: true, force: true}).catch(error => console.error("Matrix import cleanup failed", error));
        }
    }

    @Post("stop")
    @HttpCode(200)
    async stop(@Body() req: {toolId?: string; runId?: string; projectId?: string; sessionId?: string} | null) {
        if (req?.toolId !== "planning" || typeof req.runId !== "string" || !req.runId.trim() || req.runId.includes("\0")) {
            return reject("runId", "需要有效的 planning 工具标识和运行标识");
        }
        if ([req.projectId, req.sessionId].some(value => value !== undefined && typeof value !== "string")) {
            return envelope({accepted: false, reason: "projectId 和 sessionId 必须为字符串"});
        }
        const mapping = await this.db.matrixPlanningRun.findUnique({
            where: {toolId_runId: {toolId: req.toolId, runId: req.runId}}
        });
        const run = mapping && await this.db.phase2Run.findUnique({where: {id: mapping.phase2RunId}});
        if (!run) return envelope({accepted: false, reason: "未找到任务"});
        try {
            await this.runs.cancel(run.id, true);
            return envelope({accepted: true});
        } catch (error) {
            if (error instanceof ConflictException) return envelope({accepted: false, reason: error.message});
            throw error;
        }
    }
}
