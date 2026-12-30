import {BadRequestException, ConflictException, Controller, ForbiddenException, Get, Header, Post, Put, Req, Body} from "@nestjs/common";
import {Prisma} from "@prisma/client";
import {hash} from "argon2";
import {PrismaService} from "./prisma.js";
import {normalizeDynamicTestBase, normalizeMatrixAddress} from "./matrix-settings.js";
import {buildModelConfig, MODEL_CONFIG_LOCK, ModelConfigStore, parseConfig, probeModel, readModelSettings,
    resolveModelConnection, type ModelSettingsInput} from "./opencode-settings.js";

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

@Controller("settings")
export class SettingsController {
    private readonly modelConfig = new ModelConfigStore();
    constructor(private db: PrismaService) {
    }

    @Get("matrix") async getMatrix(@Req() request: any) {
        requireAdmin(request);
        const setting = await this.db.systemSetting.findUnique({where: {key: "matrixCallbackBase"}});
        const dynamic = await this.db.systemSetting.findUnique({where: {key: "dynamicTestBase"}});
        return {callbackBase: setting?.value ?? "", dynamicTestBase: dynamic?.value ?? ""};
    }

    @Put("matrix") async updateMatrix(@Req() request: any, @Body() body: {callbackBase?: unknown; dynamicTestBase?: unknown}) {
        requireAdmin(request);
        const key = "matrixCallbackBase", value = normalizeMatrixAddress(body?.callbackBase);
        const changes = [{key, value}];
        if (body.dynamicTestBase !== undefined) {
            changes.push({key: "dynamicTestBase", value: normalizeDynamicTestBase(body.dynamicTestBase)});
        }
        await this.db.$transaction([
            ...changes.map(({key, value}) => this.db.systemSetting.upsert({where: {key}, create: {key, value}, update: {value}})),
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
                    data: {username, displayName:username, passwordHash, role: "REVIEWER"},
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

    @Get("opencode") @Header("Cache-Control", "no-store") async getOpenCode(@Req() request: any) {
        requireAdmin(request);
        return readModelSettings(parseConfig(await this.modelConfig.read()));
    }

    @Post("opencode/test") async testOpenCode(@Req() request: any, @Body() body: ModelSettingsInput) {
        requireAdmin(request);
        return probeModel(resolveModelConnection(parseConfig(await this.modelConfig.read()), body));
    }

    @Put("opencode") async updateOpenCode(@Req() request: any, @Body() body: ModelSettingsInput) {
        requireAdmin(request);
        return this.db.$transaction(async tx => {
            const [lock] = await tx.$queryRaw<{locked: boolean}[]>`SELECT pg_try_advisory_xact_lock(${MODEL_CONFIG_LOCK}::bigint) AS locked`;
            if (!lock?.locked) throw new ConflictException("模型配置正在应用或生成任务正在启动，请稍后重试");
            if (await tx.phase2Run.count({where: {status: {in: ["QUEUED", "RUNNING"]}}})) {
                throw new ConflictException("存在正在排队或运行的测试需求生成任务，请先终止任务");
            }
            const previous = await this.modelConfig.read(), config = parseConfig(previous);
            const connection = resolveModelConnection(config, body);
            await probeModel(connection);
            const next = buildModelConfig(config, connection);
            await this.modelConfig.apply(previous, next, () => tx.auditLog.create({data: {
                userId: request.user.id, action: "OPENCODE_CONFIG_CHANGED", resourceType: "SystemSetting", resourceId: "opencode"
            }}));
            return readModelSettings(next);
        }, {timeout: 120000});
    }
}
