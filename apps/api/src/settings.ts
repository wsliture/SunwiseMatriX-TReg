import {BadRequestException, ConflictException, Controller, ForbiddenException, Get, Post, Put, Req, Body} from "@nestjs/common";
import {Prisma} from "@prisma/client";
import {hash} from "argon2";
import {PrismaService} from "./prisma.js";
import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";

import {normalizeMatrixAddress} from "./matrix-settings.js";

const configDirectory = process.env.OPENCODE_CONFIG_DIR || "/opencode-config";
const configPath = path.join(configDirectory, "opencode.json");
const restartPath = path.join(configDirectory, ".restart-request");
const appliedPath = path.join(configDirectory, ".restart-applied");
const matrixPlugin = "file:///plugin/dist/index.js";

function requireAdmin(request: any) {
    if (request.user?.role !== "ADMIN") throw new ForbiddenException("仅管理员可以修改系统设置")
}

export function validateNewUser(body: { username?: string; password?: string }) {
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username) throw new BadRequestException("请输入用户名");
    if (username.length > 64) throw new BadRequestException("用户名不能超过64个字符");
    if (password.length < 8 || password.length > 128) throw new BadRequestException("初始密码长度必须为8至128个字符");
    return {username, password}
}

async function healthy() {
    const auth = Buffer.from(`${process.env.OPENCODE_USERNAME || "opencode"}:${process.env.OPENCODE_PASSWORD || ""}`).toString("base64");
    try {
        const response = await fetch(`${process.env.OPENCODE_URL || "http://opencode:4096"}/global/health`, {
            headers: {Authorization: `Basic ${auth}`}, signal: AbortSignal.timeout(2000)
        });
        return response.ok
    } catch {
        return false
    }
}

@Controller("settings")
export class SettingsController {
    constructor(private db: PrismaService) {
    }

    @Get("matrix") async getMatrix(@Req() request: any) {
        requireAdmin(request);
        const setting = await this.db.systemSetting.findUnique({where: {key: "matrixCallbackBase"}});
        const dataset = await this.db.systemSetting.findUnique({where: {key: "datasetSearchUrl"}});
        return {callbackBase: setting?.value ?? "", datasetSearchUrl: dataset?.value ?? ""};
    }

    @Put("matrix") async updateMatrix(@Req() request: any, @Body() body: {callbackBase?: unknown; datasetSearchUrl?: unknown}) {
        requireAdmin(request);
        const key = "matrixCallbackBase", value = normalizeMatrixAddress(body?.callbackBase);
        const datasetKey = "datasetSearchUrl";
        let datasetSearchUrl = typeof body?.datasetSearchUrl === "string" ? body.datasetSearchUrl.trim() : "";
        if (body?.datasetSearchUrl !== undefined && typeof body.datasetSearchUrl !== "string") {
            throw new BadRequestException("Dataset 查询地址必须是字符串");
        }
        if (datasetSearchUrl) {
            try {
                const url = new URL(datasetSearchUrl);
                if (!["http:", "https:"].includes(url.protocol) || url.username || url.password
                    || url.search || url.hash || !url.pathname.endsWith("/api/v1/search")) throw new Error();
                datasetSearchUrl = url.href;
            } catch {
                throw new BadRequestException("请输入路径以 /api/v1/search 结尾的完整 HTTP(S) 地址");
            }
        }
        await this.db.$transaction([
            ...(body?.datasetSearchUrl === undefined ? [] : [this.db.systemSetting.upsert({
                where: {key: datasetKey}, create: {key: datasetKey, value: datasetSearchUrl}, update: {value: datasetSearchUrl}
            })]),
            this.db.systemSetting.upsert({where: {key}, create: {key, value}, update: {value}}),
            this.db.auditLog.create({data: {userId: request.user.id, action: "MATRIX_CONFIG_CHANGED",
                resourceType: "SystemSetting", resourceId: key}})
        ]);
        return this.getMatrix(request);
    }

    @Post("users") async createUser(@Req() request: any, @Body() body: { username?: string; password?: string }) {
        requireAdmin(request);
        const {username, password} = validateNewUser(body);
        const passwordHash = await hash(password);
        try {
            return await this.db.$transaction(async transaction => {
                const user = await transaction.user.create({
                    data: {username, passwordHash, role: "REVIEWER"},
                    select: {id: true, username: true, role: true, createdAt: true}
                });
                await transaction.auditLog.create({data: {
                    userId: request.user.id,
                    action: "USER_CREATED",
                    resourceType: "User",
                    resourceId: user.id,
                    detail: {username: user.username, role: user.role}
                }});
                return user
            })
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                throw new ConflictException("用户名已存在")
            }
            throw error
        }
    }

    @Get("opencode") async getOpenCode(@Req() request: any) {
        requireAdmin(request);
        return {content: await readFile(configPath, "utf8")}
    }

    @Put("opencode") async updateOpenCode(@Req() request: any, @Body() body: { content?: string }) {
        requireAdmin(request);
        if (await this.db.phase2Run.count({where: {status: {in: ["QUEUED", "RUNNING"]}}})) {
            throw new ConflictException("存在正在排队或运行的测试需求生成任务，请先终止任务")
        }
        let value: Record<string, unknown>;
        try {
            value = JSON.parse(body.content || "")
        } catch {
            throw new BadRequestException("OpenCode配置不是合法JSON")
        }
        if (!value || Array.isArray(value) || typeof value !== "object") throw new BadRequestException("OpenCode配置必须是JSON对象");
        const plugins = Array.isArray(value.plugin) ? value.plugin.filter(item => typeof item === "string") : [];
        if (!plugins.includes(matrixPlugin)) plugins.push(matrixPlugin);
        value.plugin = plugins;
        const content = JSON.stringify(value, null, 2) + "\n", token = randomUUID();
        await mkdir(configDirectory, {recursive: true});
        const temporary = `${configPath}.${token}.tmp`;
        await writeFile(temporary, content, {encoding: "utf8", mode: 0o600});
        await rename(temporary, configPath);
        await writeFile(restartPath, token, "utf8");
        await this.db.auditLog.create({data: {
            userId: request.user.id, action: "OPENCODE_CONFIG_CHANGED", resourceType: "SystemSetting", resourceId: "opencode"
        }});
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 500));
            const applied = await readFile(appliedPath, "utf8").catch(() => "");
            if (applied.trim() === token && await healthy()) return {content}
        }
        throw new ConflictException("配置已保存，但OpenCode服务未能在30秒内恢复，请检查服务日志")
    }
}
