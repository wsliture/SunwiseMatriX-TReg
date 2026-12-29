import {MatrixProjectAccess} from "./matrix-project-access.js";
import {readWithRunClock, withElapsed} from "./run-clock.js";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    Injectable,
    NotFoundException,
    Param,
    Patch,
    Post,
    Query,
    Req
} from "@nestjs/common";
import {PrismaService} from "./prisma.js";
import {mkdir, readdir, rm, readFile, realpath} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {createWriteStream} from "node:fs";
import path from "node:path";
import {pipeline} from "node:stream/promises";
import {safeExtract} from "./archive.js";
import {Queue} from "bullmq";
import {Redis} from "ioredis";
import {Prisma} from "@prisma/client";
import {selectCurrentActivity} from "./project-activity.js";
import {buildPhase2Document} from "./phase2-document.js";
import {calculateReviewSummary} from "./review-summary.js";
import {buildCoverage, type TraceRow} from "./coverage.js";
import {discardStage, materializeDocuments, parseSelection, projectDirectory, sourceFiles, stageDocuments} from "./project-documents.js";

const documentQueue = new Queue("document-index", {connection: new Redis(process.env.REDIS_URL || "redis://localhost:6379", {maxRetriesPerRequest: null})});
const generationQueue = new Queue("phase2", {connection: new Redis(process.env.REDIS_URL || "redis://localhost:6379", {maxRetriesPerRequest: null})});
const PROJECT_PAGE_SIZE = 9;
const DASHBOARD_PAGE_SIZES = [20, 50, 100] as const;
const DASHBOARD_DEFAULT_PAGE_SIZE = DASHBOARD_PAGE_SIZES[0];
const DASHBOARD_COVERAGE_CONCURRENCY = 8;
const projectActivityFields = {
    status: true, currentStage: true, progress: true, startedAt: true, finishedAt: true, createdAt: true
} as const;
const dashboardRunFields = {...projectActivityFields, id: true, sourceVersion: true,
    accumulatedElapsedMs: true, attemptStartedAt: true} as const;
const activeStatuses = ["QUEUED", "RUNNING"] as const;

export function dashboardStatus(projectStatus: string, runStatus?: string, publishStatus?: string) {
    if (publishStatus === "QUEUED" || publishStatus === "RUNNING" || projectStatus === "REBUILDING") return "REBUILDING";
    if (runStatus === "QUEUED" || runStatus === "RUNNING") return runStatus;
    if (projectStatus === "IMPORTING") return "IMPORTING";
    if (runStatus === "CANCELLED") return "CANCELLED";
    if (runStatus === "FAILED" || projectStatus === "FAILED") return "FAILED";
    if (projectStatus === "READY_FOR_REVIEW") return "SUCCEEDED";
    return "PENDING";
}

export const REQUIRED = ["chapter1-scope.json", "chapter2-system-overview.json", "hardware-interface-model.json", "functional-test-content.json", "performance-test-content.json", "interface-test-content.json", "reliability-safety-test-content.json", "margin-test-content.json", "boundary-test-content.json", "data-processing-test-content.json", "recovery-test-content.json", "strength-test-content.json", "phase2-test-traceability.json"];

export async function findProjectRoot(root: string) {
    const entries = await readdir(root, {withFileTypes: true});
    if (entries.some(x => x.isFile() && x.name.toLowerCase().endsWith(".docx"))) return root;
    const dirs = entries.filter(x => x.isDirectory());
    if (dirs.length === 1) return findProjectRoot(path.join(root, dirs[0].name));
    return root
}

@Injectable()
export class ProjectsService {
    constructor(private db: PrismaService) {
    }

    list() {
        return readWithRunClock(this.db, async (tx, now) => (await tx.project.findMany({
            orderBy: [{createdAt: "desc"}, {id: "desc"}],
            include: {runs: {orderBy: [{createdAt: "desc"}, {id: "desc"}], take: 1},
                editRuns: {orderBy: {createdAt: "desc"}, take: 1}, documents: true}
        })).map(project => {
            const {editRuns, ...visible} = project;
            return {...visible, runs: project.runs.map(run => withElapsed(run, now)),
                currentActivity: selectCurrentActivity(project.status, project.runs[0], editRuns[0])}
        }))
    }

    listPage(search: string, requestedPage: number) {
        const where: Prisma.ProjectWhereInput = search
            ? {name: {contains: search.replace(/[\\%_]/g, character => "\\" + character), mode: "insensitive"}}
            : {};
        return this.db.$transaction(async tx => {
            const total = await tx.project.count({where});
            const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / PROJECT_PAGE_SIZE)));
            const projects = await tx.project.findMany({
                where,
                orderBy: [{createdAt: "desc"}, {id: "desc"}],
                skip: (page - 1) * PROJECT_PAGE_SIZE,
                take: PROJECT_PAGE_SIZE,
                select: {
                    id: true, name: true, createdAt: true, status: true,
                    runs: {orderBy: [{createdAt: "desc"}, {id: "desc"}], take: 1, select: projectActivityFields},
                    editRuns: {orderBy: [{createdAt: "desc"}, {id: "desc"}], take: 1, select: projectActivityFields}
                }
            });
            const items = projects.map(({runs, editRuns, ...project}) => ({
                ...project, currentActivity: selectCurrentActivity(project.status, runs[0], editRuns[0])
            }));
            return {items, total, page, pageSize: PROJECT_PAGE_SIZE};
        }, {isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead});
    }

    async dashboard(search: string, requestedPage: number, filter: string, pageSize: number = DASHBOARD_DEFAULT_PAGE_SIZE) {
        return readWithRunClock(this.db, async (tx, now) => {
            // Only compact metadata is read for filtering and global status counts.
            const projects = await tx.project.findMany({orderBy: [{createdAt: "desc"}, {id: "desc"}], select: {
                id: true, name: true, source: true, sourceVersion: true, status: true, createdAt: true, updatedAt: true,
                workspacePath: true,
                runs: {orderBy: [{createdAt: "desc"}, {id: "desc"}], take: 1, select: dashboardRunFields},
                editRuns: {where: {status: {in: [...activeStatuses]}}, take: 1, orderBy: {createdAt: "desc"},
                    select: {...projectActivityFields, id: true}}
            }});
            const cards = projects.map(p => {
                const run = p.runs[0]?.sourceVersion === p.sourceVersion ? withElapsed(p.runs[0], now) : undefined;
                const publish = p.editRuns[0];
                const status = dashboardStatus(p.status, run?.status, publish?.status);
                const activity = selectCurrentActivity(p.status, run, publish);
                return {p, run, status, activity};
            });
            const statistics = {total: cards.length,
                running: cards.filter(x => ["QUEUED", "RUNNING", "REBUILDING"].includes(x.status)).length,
                completed: cards.filter(x => x.status === "SUCCEEDED").length,
                stopped: cards.filter(x => x.status === "CANCELLED").length,
                failed: cards.filter(x => x.status === "FAILED").length};
            const filtered = cards.filter(x => (!filter || x.status === filter || filter === "ACTIVE" && ["QUEUED", "RUNNING", "REBUILDING"].includes(x.status)) &&
                (!search || x.p.name.toLowerCase().includes(search.toLowerCase())));
            const total = filtered.length, page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
            const pageCards = filtered.slice((page - 1) * pageSize, page * pageSize);
            // Load nodes only for the visible page, in one query rather than up to 100 individual queries.
            const pageNodes = pageCards.length ? await tx.testRequirementNode.findMany({
                where: {projectId: {in: pageCards.map(({p}) => p.id)}},
                select: {projectId: true, nodeType: true, businessId: true, artifact: true, content: true}
            }) : [];
            const nodesByProject = new Map<string, typeof pageNodes>();
            for (const node of pageNodes) {
                const group = nodesByProject.get(node.projectId);
                if (group) group.push(node);
                else nodesByProject.set(node.projectId, [node]);
            }
            const buildCard = async ({p, run, status, activity}: typeof pageCards[number]) => {
                const nodes = nodesByProject.get(p.id) ?? [];
                const count = nodes.filter(n => n.nodeType === "requirement").length;
                let coverage: number | null = null;
                if (status === "SUCCEEDED") {
                    try {
                        const trace = JSON.parse(await readFile(path.join(p.workspacePath, ".matrix/data/phase2-test-traceability.json"), "utf8")) as {rows: TraceRow[]};
                        const {total, covered, applicable} = buildCoverage(trace.rows, [], nodes);
                        coverage = applicable ? Math.round(10000 * covered / applicable) / 100 : total ? 100 : 0;
                    } catch { /* Missing or invalid trace data is not a zero coverage result. */ }
                }
                return {id: p.id, name: p.name, source: p.source, sourceVersion: p.sourceVersion,
                    status: p.status, dashboardStatus: status, createdAt: p.createdAt, updatedAt: p.updatedAt,
                    currentActivity: activity, latestRun: run ?? null, hasHistory: Boolean(p.runs.length),
                    requirementCount: count || (status === "SUCCEEDED" ? 0 : null), coverage};
            };
            // Bound concurrent trace-file reads while preserving the project's original ordering.
            const items: Awaited<ReturnType<typeof buildCard>>[] = [];
            for (let i = 0; i < pageCards.length; i += DASHBOARD_COVERAGE_CONCURRENCY) {
                items.push(...await Promise.all(pageCards.slice(i, i + DASHBOARD_COVERAGE_CONCURRENCY).map(buildCard)));
            }
            return {items, total, page, pageSize, statistics};
        });
    }

    async sourceDocuments(id: string) {
        const project = await this.db.project.findUniqueOrThrow({where: {id}});
        if (project.source !== "MANUAL") throw new ConflictException("Matrix 受管项目的源文档由 Matrix 管理");
        const dir = await realpath(projectDirectory(id)), workspace = await realpath(project.workspacePath);
        if (!workspace.startsWith(dir + path.sep)) throw new BadRequestException("项目工作区不合法");
        const documents = (await sourceFiles(workspace)).map(({name, relative}) => ({name, relative}));
        return {name: project.name, sourceVersion: project.sourceVersion, documents};
    }

    async histories(id: string) {
        return readWithRunClock(this.db, async (tx, now) => {
            if (!await tx.project.findUnique({where: {id}, select: {id: true}})) throw new NotFoundException("项目不存在");
            const runs = await tx.phase2Run.findMany({where: {projectId: id}, orderBy: [{createdAt: "desc"}, {id: "desc"}]});
            return runs.map(run => withElapsed(run, now));
        });
    }

    async saveDocuments(userId: string, body: any, id?: string) {
        const name = typeof body?.name === "string" ? body.name.trim() : "";
        if (!name || name.length > 100) throw new BadRequestException("项目名称长度必须为1至100个字符");
        const selection = parseSelection(body.documents);
        const original = id ? await this.db.project.findUniqueOrThrow({where: {id}}) : undefined;
        if (original && (original.source !== "MANUAL" || original.sourceVersion !== body.sourceVersion))
            throw new ConflictException("项目来源或文档版本已改变，请刷新");
        const previous = original && await this.sourceDocuments(original.id);
        const changed = !previous || selection.length !== previous.documents.length ||
            selection.some(item => !item.existing || !previous.documents.some(doc => doc.relative === item.existing)) ||
            new Set(selection.map(item => item.existing)).size !== selection.length;
        if (original && changed && !body.confirmSourceChange && await this.db.phase2Run.count({where: {projectId: original.id}}))
            throw new ConflictException("源文档变化需要重新生成，请确认后保存");
        const newId = original?.id ?? randomUUID();
        const target = path.join(projectDirectory(newId), "source-versions", randomUUID(), "source");
        let committed = false;
        try {
            if (changed) await materializeDocuments(userId, selection, target, original?.workspacePath);
            const saved = await this.db.$transaction(async tx => {
                if (original) {
                    await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${newId} FOR UPDATE`;
                    const current = await tx.project.findUniqueOrThrow({where: {id: newId}});
                    if (current.sourceVersion !== original.sourceVersion || current.workspacePath !== original.workspacePath || current.updatedAt.getTime() !== original.updatedAt.getTime())
                        throw new ConflictException("项目已发生变化，请刷新后重试");
                    if (!changed) return tx.project.update({where: {id: newId}, data: {name}});
                    if (current.status === "IMPORTING" || await tx.phase2Run.count({where: {projectId: newId, status: {in: [...activeStatuses]}}}) ||
                        await tx.phase2EditRun.count({where: {projectId: newId, status: {in: [...activeStatuses]}}}))
                        throw new ConflictException("项目正在导入、执行或发布，请等待任务结束");
                    if (await tx.phase2EditRun.count({where: {projectId: newId, draftStatus: "PUBLISH_FAILED"}}))
                        throw new ConflictException("存在发布失败的编辑稿，请先重新发布或放弃编辑稿");
                    if ((await generationQueue.getJobs(["active"])).some(job => job.data?.projectId === newId))
                        throw new ConflictException("执行任务仍在停止过程中，请稍后重试");
                    // Historical workspaces and formal version snapshots stay in place.
                    await tx.review.updateMany({where: {projectId: newId, invalidatedAt: null}, data: {invalidatedAt: new Date()}});
                    await tx.traceLink.deleteMany({where: {projectId: newId}});
                    await tx.document.deleteMany({where: {projectId: newId}});
                    await tx.testRequirementNode.deleteMany({where: {projectId: newId}});
                }
                const data = {name, workspacePath: target, status: "IMPORTING" as const, missingArtifacts: REQUIRED};
                const project = original
                    ? await tx.project.update({where: {id: newId}, data: {...data, sourceVersion: {increment: 1}}})
                    : await tx.project.create({data: {...data, id: newId}});
                await documentQueue.add("index-project", {projectId: newId, workspacePath: target, sourceVersion: project.sourceVersion, autoStart: !original},
                    {jobId: `document-index-${newId}-${project.sourceVersion}`, delay: 1000, attempts: 3, backoff: {type: "fixed", delay: 2000}, removeOnComplete: true});
                return project;
            }, {timeout: 30000});
            committed = true;
            for (const token of new Set(selection.flatMap(item => item.token ? [item.token] : []))) await discardStage(userId, token).catch(() => undefined);
            return saved;
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("项目名称已存在，请使用其他名称");
            throw error;
        } finally {
            if (changed && !committed) await rm(path.dirname(target), {recursive: true, force: true});
        }
    }

    async get(id: string) {
        return readWithRunClock(this.db, async (tx, now) => {
            const project = await tx.project.findUnique({
                where: {id},
                include: {documents: true, runs: {orderBy: [{createdAt: "desc"}, {id: "desc"}]}}
            });
            if (!project) throw new NotFoundException("项目不存在或已被删除");
            let reviewSummary = null;
            if (project.status === "READY_FOR_REVIEW") {
                try {
                    const [requirements, reviews] = await Promise.all([
                        tx.testRequirementNode.findMany({where: {projectId: id}}),
                        tx.review.findMany({where: {projectId: id, invalidatedAt: null}, select: {nodeId: true}})
                    ]);
                    const document = await buildPhase2Document(project.workspacePath, requirements);
                    reviewSummary = calculateReviewSummary(document, reviews)
                } catch {
                    // Older or incomplete workspaces may not have a renderable formal Phase 2 document.
                    reviewSummary = null
                }
            }
            const matrixRun = project.source === "MATRIX" && await tx.matrixPlanningRun.findFirst({
                where: {projectId: id, phase2RunId: project.runs[0]?.id}, select: {phase2RunId: true}
            });
            return {...project, matrixRunId: matrixRun ? matrixRun.phase2RunId : null, runs: project.runs.filter(run => run.sourceVersion === project.sourceVersion).map(run => withElapsed(run, now)), reviewSummary}
        })
    }

    async remove(id: string) {
        const project = await this.db.project.findUnique({
            where: {id},
            include: {runs: {select: {id: true, status: true}}}
        });
        if (!project) throw new NotFoundException("项目不存在或已被删除");
        if (project.status === "IMPORTING" || project.status === "REBUILDING" || project.runs.some(run => run.status === "QUEUED" || run.status === "RUNNING")) {
            throw new ConflictException("项目正在生成测试需求，请先终止任务")
        }
        if ((await generationQueue.getJobs(["active"])).some(job => job.data?.projectId === id))
            throw new ConflictException("执行任务仍在停止过程中，请稍后重试");
        const documentJob = await documentQueue.getJob(`document-index-${id}-${project.sourceVersion}`) ?? await documentQueue.getJob(`document-index-${id}`),
            documentState = await documentJob?.getState();
        if (documentState === "active") throw new ConflictException("项目文档正在建立索引，请稍后再删除");
        await documentJob?.remove();
        const root = path.resolve(process.env.PROJECTS_ROOT || "/data/projects"), projectDir = path.resolve(root, id);
        if (projectDir === root || !projectDir.startsWith(root + path.sep)) {
            throw new BadRequestException("项目目录不合法，拒绝删除")
        }
        await rm(projectDir, {recursive: true, force: true});
        await this.db.project.delete({where: {id}});
        return {id}
    }

    async create(request: any) {
        const file = await request.file();
        if (!file || !file.filename.toLowerCase().endsWith(".zip")) throw new BadRequestException("请上传ZIP压缩包");
        const name = String(file.fields?.name?.value || "").trim();
        if (!name || name.length > 100) throw new BadRequestException("项目名称长度必须为1至100个字符");
        const existing = await this.db.project.findUnique({where: {name}, select: {id: true}});
        if (existing) throw new ConflictException("项目名称已存在，请使用其他名称");
        const root = process.env.PROJECTS_ROOT || "/data/projects";
        let project;
        try {
            project = await this.db.project.create({
                data: {
                    name,
                    workspacePath: "pending-" + Date.now()
                }
            })
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                throw new ConflictException("项目名称已存在，请使用其他名称")
            }
            throw error
        }
        const workspace = path.join(root, project.id), archive = path.join(workspace, "upload.zip"),
            extract = path.join(workspace, "source");
        try {
            await mkdir(workspace, {recursive: true});
            await pipeline(file.file, createWriteStream(archive));
            await safeExtract(archive, extract, {docxOnly: true});
            const projectRoot = await findProjectRoot(extract), updated = await this.db.project.update({
                where: {id: project.id},
                data: {workspacePath: projectRoot, status: "PENDING_GENERATION", missingArtifacts: REQUIRED}
            });
            await documentQueue.add("index-project", {
                projectId: project.id,
                workspacePath: projectRoot
            }, {jobId: `document-index-${project.id}`, removeOnComplete: true});
            return updated
        } catch (error) {
            await rm(workspace, {recursive: true, force: true});
            await this.db.project.delete({where: {id: project.id}}).catch(() => undefined);
            throw error
        }
    }
}

@Controller("projects")
export class ProjectsController {
    constructor(private projects: ProjectsService) {
    }

    @Get() list() {
        return this.projects.list()
    }

    @Get("list") listPage(@Query("q") search: unknown = "", @Query("page") rawPage: unknown = "1") {
        if (typeof search !== "string" || search.includes("\0")) throw new BadRequestException("搜索词无效");
        if (typeof rawPage !== "string" || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(Number(rawPage)) || Number(rawPage) < 1) {
            throw new BadRequestException("页码必须为正整数");
        }
        return this.projects.listPage(search.trim(), Number(rawPage));
    }

    @Get("dashboard") dashboard(@Query("q") search: string = "", @Query("page") page: string = "1", @Query("status") status: string = "",
                                 @Query("pageSize") pageSize: string = String(DASHBOARD_DEFAULT_PAGE_SIZE)) {
        if (typeof search !== "string" || search.length > 1000 || !/^\d+$/.test(page) || !Number.isSafeInteger(Number(page)) || Number(page) < 1 ||
            !["", "ACTIVE", "QUEUED", "RUNNING", "REBUILDING", "IMPORTING", "SUCCEEDED", "CANCELLED", "FAILED", "PENDING"].includes(status))
            throw new BadRequestException("项目筛选参数无效");
        if (!DASHBOARD_PAGE_SIZES.some(size => String(size) === pageSize)) throw new BadRequestException("每页项目数必须为 20、50 或 100");
        return this.projects.dashboard(search.trim(), Number(page), status, Number(pageSize));
    }

    private editor(req: any) {
        if (!["ADMIN", "REVIEWER"].includes(req.user?.role) || !req.user?.id) throw new ForbiddenException("没有项目编辑权限");
        return String(req.user.id);
    }

    @Post("uploads") stage(@Req() req: any) { return stageDocuments(req, this.editor(req)); }
    @Delete("uploads/:token") discard(@Param("token") token: string, @Req() req: any) { return discardStage(this.editor(req), token); }
    @Post("create") createFromDocuments(@Body() body: unknown, @Req() req: any) { return this.projects.saveDocuments(this.editor(req), body); }
    @Get(":id/source-documents") sourceDocuments(@Param("id") id: string, @Req() req: any) {
        this.editor(req); return this.projects.sourceDocuments(id);
    }
    @Patch(":id") update(@Param("id") id: string, @Body() body: unknown, @Req() req: any) { return this.projects.saveDocuments(this.editor(req), body, id); }
    @Get(":id/run-history") histories(@Param("id") id: string) { return this.projects.histories(id); }

    @MatrixProjectAccess("id")
    @Get(":id") get(@Param("id") id: string) {
        return this.projects.get(id)
    }

    @Delete(":id") remove(@Param("id") id: string, @Req() req: any) {
        if (req.user?.role !== "ADMIN") throw new ForbiddenException("仅管理员可以删除项目");
        return this.projects.remove(id)
    }

    @Post() create(@Req() req: any) {
        return this.projects.create(req)
    }
}
