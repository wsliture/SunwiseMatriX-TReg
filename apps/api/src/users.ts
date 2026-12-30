import {BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req} from "@nestjs/common";
import {Prisma, Role} from "@prisma/client";
import {hash} from "argon2";
import {PrismaService} from "./prisma.js";
import {MATRIX_ANONYMOUS_USER_ID} from "./matrix-project-access.js";

const publicFields = {id:true, username:true, displayName:true, department:true, remark:true, role:true,
    active:true, createdAt:true, updatedAt:true, lastLoginAt:true} satisfies Prisma.UserSelect;
const humanUsers: Prisma.UserWhereInput = {id:{not:MATRIX_ANONYMOUS_USER_ID}};
const roles = ["ADMIN","REVIEWER","VIEWER"] as const;
function admin(req: any): string {
    if (req.user?.role !== "ADMIN" || !req.user.id || req.user.id === MATRIX_ANONYMOUS_USER_ID) throw new ForbiddenException("仅管理员可以管理用户");
    return req.user.id;
}
function text(value: unknown, label: string, max: number, required = false) {
    if (value == null && !required) return null;
    if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw new BadRequestException(label+"格式不正确");
    return value.trim() || null;
}
function roleValue(value: unknown): Role {
    if (!roles.includes(value as Role)) throw new BadRequestException("无效的用户角色");
    return value as Role;
}
function activeValue(value: unknown): boolean {
    if (typeof value !== "boolean") throw new BadRequestException("无效的账号状态");
    return value;
}
function passwordValue(value: unknown): string {
    if (typeof value !== "string" || value.length < 8 || value.length > 128) throw new BadRequestException("密码长度必须为8至128个字符");
    return value;
}
export function validateUserProfile(body: Record<string, unknown>) {
    return {displayName:text(body.displayName,"姓名",64,true)!, department:text(body.department,"所属部门",128),
        remark:text(body.remark,"备注",500), role:roleValue(body.role), active:activeValue(body.active)};
}
export function userListOptions(query: Record<string, unknown>) {
    const search = text(query.q,"搜索内容",128) || "";
    const role = query.role ? roleValue(query.role) : undefined;
    const active = query.status === "active" ? true : query.status === "disabled" ? false : undefined;
    if (query.status && active === undefined) throw new BadRequestException("无效的状态筛选");
    const raw = Number(query.pageSize), pageSize = [20,50,100].includes(raw) ? raw : 20;
    const requested = Number(query.page), page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
    const where: Prisma.UserWhereInput = {...humanUsers, ...(role ? {role} : {}), ...(active !== undefined ? {active} : {}),
        ...(search ? {OR:["username","displayName","department"].map(field => ({[field]:{contains:search,mode:"insensitive"}}))} : {})};
    return {where,page,pageSize};
}
function conflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2002") throw new ConflictException("用户名已存在");
        if (error.code === "P2034") throw new ConflictException("用户信息正在被其他管理员修改，请刷新后重试");
    }
    throw error;
}
@Controller("users")
export class UsersController {
    constructor(private db: PrismaService) {}

    @Get() async list(@Req() req: any, @Query() query: Record<string, unknown>) {
        admin(req);
        const {where,page,pageSize} = userListOptions(query);
        return this.db.$transaction(async tx => {
            const [total, all, active, administrators] = await Promise.all([
                tx.user.count({where}), tx.user.count({where:humanUsers}),
                tx.user.count({where:{...humanUsers,active:true}}),
                tx.user.count({where:{...humanUsers,role:"ADMIN"}})
            ]);
            const currentPage = Math.min(page,Math.max(1,Math.ceil(total/pageSize)));
            const items = await tx.user.findMany({where,select:publicFields,orderBy:[{createdAt:"desc"},{id:"asc"}],skip:(currentPage-1)*pageSize,take:pageSize});
            return {items,total,page:currentPage,pageSize,statistics:{total:all,active,disabled:all-active,administrators}};
        },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    }

    @Post() async create(@Req() req: any, @Body() body: Record<string, unknown>) {
        const actor = admin(req), username = text(body?.username,"用户名",64,true)!;
        const profile = validateUserProfile(body), passwordHash = await hash(passwordValue(body.password));
        try {
            return await this.db.$transaction(async tx => {
                const user = await tx.user.create({data:{username,passwordHash,...profile},select:publicFields});
                await tx.auditLog.create({data:{userId:actor,action:"USER_CREATED",resourceType:"User",resourceId:user.id,detail:{username,role:user.role,active:user.active}}});
                return user;
            });
        } catch (error) { conflict(error); }
    }

    @Patch(":id") async update(@Req() req: any, @Param("id") id: string, @Body() body: Record<string, unknown>) {
        const actor = admin(req);
        if (id === MATRIX_ANONYMOUS_USER_ID) throw new NotFoundException("用户不存在");
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException("无效的用户信息");
        const data: Prisma.UserUpdateInput = {};
        if ("displayName" in body) data.displayName = text(body.displayName,"姓名",64,true)!;
        if ("department" in body) data.department = text(body.department,"所属部门",128);
        if ("remark" in body) data.remark = text(body.remark,"备注",500);
        if ("role" in body) data.role = roleValue(body.role);
        if ("active" in body) data.active = activeValue(body.active);
        if (!Object.keys(data).length) throw new BadRequestException("没有可修改的用户信息");
        try {
            return await this.db.$transaction(async tx => {
                // Serializable isolation protects the last active administrator against concurrent changes.
                const before = await tx.user.findUnique({where:{id},select:publicFields});
                if (!before) throw new NotFoundException("用户不存在");
                const nextRole = (data.role as Role | undefined) ?? before.role, nextActive = (data.active as boolean | undefined) ?? before.active;
                if (id === actor && (!nextActive || nextRole !== "ADMIN")) throw new ForbiddenException("不能停用或降级自己的管理员账号");
                if (before.active && before.role === "ADMIN" && (!nextActive || nextRole !== "ADMIN")) {
                    const remaining = await tx.user.count({where:{...humanUsers,role:"ADMIN",active:true,id:{notIn:[id,MATRIX_ANONYMOUS_USER_ID]}}});
                    if (!remaining) throw new ConflictException("至少保留一个正常的管理员账号");
                }
                const sessionChanged = nextRole !== before.role || nextActive !== before.active;
                const user = await tx.user.update({where:{id},data:{...data,updatedAt:new Date(),...(sessionChanged ? {sessionVersion:{increment:1}} : {})},select:publicFields});
                await tx.auditLog.create({data:{userId:actor,action:"USER_UPDATED",resourceType:"User",resourceId:id,
                    detail:{before:{role:before.role,active:before.active},after:{role:user.role,active:user.active},fields:Object.keys(data)}}});
                return user;
            },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
        } catch (error) { conflict(error); }
    }

    @Post(":id/reset-password") async reset(@Req() req: any, @Param("id") id: string, @Body() body: {password?: unknown}) {
        const actor = admin(req);
        if (id === MATRIX_ANONYMOUS_USER_ID) throw new NotFoundException("用户不存在");
        if (id === actor) throw new BadRequestException("请通过系统管理修改自己的密码");
        const passwordHash = await hash(passwordValue(body?.password));
        return this.db.$transaction(async tx => {
            const user = await tx.user.findUnique({where:{id},select:{id:true}});
            if (!user) throw new NotFoundException("用户不存在");
            await tx.user.update({where:{id},data:{passwordHash,sessionVersion:{increment:1},updatedAt:new Date()}});
            await tx.auditLog.create({data:{userId:actor,action:"USER_PASSWORD_RESET",resourceType:"User",resourceId:id}});
            return {ok:true};
        });
    }
}
