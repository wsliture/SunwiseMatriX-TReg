import {BadGatewayException, BadRequestException, GatewayTimeoutException, NotFoundException} from "@nestjs/common";
import type {PrismaService} from "./prisma.js";
import {normalizeDynamicTestBase} from "./matrix-settings.js";

const statuses = new Set(["已通过", "未通过", "待执行", "阻塞", "未判定"]);
const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;

function validMapping(row: unknown) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return false;
    const entries = Object.entries(row);
    if (entries.length !== 1) return false;
    const [id, cases] = entries[0];
    return text(id) && Array.isArray(cases) && cases.every(item =>
        item && text(item.caseId) && text(item.caseName) && statuses.has(item.status));
}

export async function dynamicTrace(db: PrismaService, projectId: string, runId?: string) {
    if (runId !== undefined && (!text(runId) || runId.includes("\0"))) throw new BadRequestException("无效的 runId");
    const setting = await db.systemSetting.findUnique({where: {key: "dynamicTestBase"}});
    if (!setting?.value) return [];
    const mappings = await db.matrixPlanningRun.findMany({
        where: {projectId, toolId: "planning", phase2RunId: runId},
        select: {phase2RunId: true, externalProjectId: true, runId: true}
    });
    if (!mappings.length) return [];
    const latest = await db.phase2Run.findFirst({
        where: {projectId, project: {source: "MATRIX"}, id: {in: mappings.map(m => m.phase2RunId)}},
        orderBy: [{createdAt: "desc"}, {id: "desc"}], select: {id: true}
    });
    const mapping = mappings.find(m => m.phase2RunId === latest?.id);
    if (!mapping) return [];
    const signal = AbortSignal.timeout(10000);
    try {
        const response = await fetch(normalizeDynamicTestBase(setting.value) + "/tc/api/traceability", {
            method: "POST", headers: {"Content-Type": "application/json"}, signal, redirect: "error",
            body: JSON.stringify({projectId: mapping.externalProjectId, planningRunId: mapping.runId})
        });
        if (response.status === 404 && (await response.json())?.error_code === "MATRIX_DESIGN_NOT_PUBLISHED") {
            throw new NotFoundException({statusCode: 404, error_code: "MATRIX_DESIGN_NOT_PUBLISHED",
                message: "该策划轮次尚无已发布用例"});
        }
        if (response.status === 200) {
            const rows = await response.json();
            if (Array.isArray(rows) && rows.every(validMapping)) return rows;
        }
    } catch (error) {
        if (error instanceof NotFoundException) throw error;
        if (signal.aborted) throw new GatewayTimeoutException("动态测试服务请求超时");
    }
    throw new BadGatewayException("动态用例追溯数据获取失败，请检查动态测试服务");
}
