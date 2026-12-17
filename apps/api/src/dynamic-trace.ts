import {HttpException} from "@nestjs/common";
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

function failure(statusCode: number, error_code: string, message: string) {
    return new HttpException({statusCode, error_code, message}, statusCode);
}

function invalidParameters() {
    return failure(400, "TC_BAD_REQUEST", "请求参数有误，请检查项目 ID 和策划轮次 ID");
}

export async function dynamicTrace(db: PrismaService, projectId: string, runId?: string, includeAvailability = false) {
    const result = (availability: "available" | "unconfigured" | "unmapped", rows: unknown[] = []) =>
        includeAvailability ? {availability, rows} : rows;
    if (runId !== undefined && (!text(runId) || runId.includes("\0"))) throw invalidParameters();
    const setting = await db.systemSetting.findUnique({where: {key: "dynamicTestBase"}});
    if (!setting?.value) return result("unconfigured");
    const mappings = await db.matrixPlanningRun.findMany({
        where: {projectId, toolId: "planning", phase2RunId: runId},
        select: {phase2RunId: true, externalProjectId: true, runId: true}
    });
    if (!mappings.length) return result("unmapped");
    const latest = await db.phase2Run.findFirst({
        where: {projectId, project: {source: "MATRIX"}, id: {in: mappings.map(m => m.phase2RunId)}},
        orderBy: [{createdAt: "desc"}, {id: "desc"}], select: {id: true}
    });
    const mapping = mappings.find(m => m.phase2RunId === latest?.id);
    if (!mapping) return result("unmapped");
    const signal = AbortSignal.timeout(10000);
    let response: Response;
    try {
        response = await fetch(normalizeDynamicTestBase(setting.value) + "/api/traceability", {
            method: "POST", headers: {"Content-Type": "application/json"}, signal, redirect: "error",
            body: JSON.stringify({projectId: mapping.externalProjectId, planningRunId: mapping.runId})
        });
    } catch {
        if (signal.aborted) throw failure(504, "TC_TIMEOUT", "动态测试服务请求超时，请稍后重试");
        throw failure(502, "TC_NETWORK_ERROR", "无法连接动态测试服务，请检查服务地址及网络");
    }
    if (response.status === 200 || response.status === 404) {
        const body = await response.json().catch(() => null);
        if (signal.aborted) throw failure(504, "TC_TIMEOUT", "动态测试服务请求超时，请稍后重试");
        if (response.status === 200) {
            if (Array.isArray(body) && body.every(validMapping)) return result("available", body);
            throw failure(502, "TC_INVALID_RESPONSE", "动态测试服务返回的数据格式异常");
        }
        const code = body?.error_code;
        if (code === "MATRIX_PROJECT_UNBOUND") throw failure(404, code, "当前项目尚未绑定动态测试项目");
        if (code === "MATRIX_DESIGN_NOT_PUBLISHED") throw failure(404, code, "该策划轮次尚无已发布用例");
        throw failure(404, "TC_NOT_FOUND", "未找到动态测试追溯资源，请检查服务地址");
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 400) throw invalidParameters();
    if (response.status === 409) throw failure(409, "TC_CONFLICT", "动态测试数据不一致，请刷新后重试");
    if (response.status >= 500) throw failure(502, "TC_SERVICE_ERROR", "动态测试服务异常，请检查 TC 服务状态");
    throw failure(502, "TC_UNKNOWN_ERROR", "动态用例追溯数据获取失败，请稍后重试");
}
