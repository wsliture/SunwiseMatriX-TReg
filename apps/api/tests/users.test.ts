import {BadRequestException, ConflictException, ForbiddenException, NotFoundException} from "@nestjs/common";
import {verify} from "argon2";
import {describe, expect, it, vi} from "vitest";
import {UsersController, userListOptions, validateUserProfile} from "../src/users.js";
import {MATRIX_ANONYMOUS_USER_ID} from "../src/matrix-project-access.js";

const admin = {user:{id:"admin",role:"ADMIN"}};
const row = {id:"person",username:"person",displayName:"Tester",department:null,remark:null,role:"ADMIN",active:true};
function fixture(before = row) {
    const user = {findUnique:vi.fn().mockResolvedValue(before),count:vi.fn().mockResolvedValue(1),
        create:vi.fn().mockImplementation(async ({data})=>({...row,role:data.role})),
        update:vi.fn().mockImplementation(async ({data})=>({...before,...data})),findMany:vi.fn().mockResolvedValue([row])};
    const auditLog = {create:vi.fn()};
    const db = {$transaction:vi.fn(async (fn)=>fn({user,auditLog}))};
    return {controller:new UsersController(db as any),user,auditLog,db};
}
describe("user management",()=>{
    it("normalizes profile and query filters and rejects invalid roles/status",()=>{
        expect(validateUserProfile({displayName:"  Tester  ",department:"",role:"VIEWER",active:true})).toEqual({displayName:"Tester",department:null,remark:null,role:"VIEWER",active:true});
        expect(()=>validateUserProfile({displayName:"",role:"ADMIN",active:true})).toThrow(BadRequestException);
        expect(()=>userListOptions({role:"UNKNOWN"})).toThrow(BadRequestException);
        expect(userListOptions({q:" tester ",status:"disabled",role:"REVIEWER",pageSize:"100",page:"3"})).toMatchObject({page:3,pageSize:100,where:{id:{not:MATRIX_ANONYMOUS_USER_ID},active:false,role:"REVIEWER"}});
    });
    it("protects listing and mutations against non-admins",async()=>{
        const {controller,db}=fixture(), viewer={user:{id:"viewer",role:"VIEWER"}};
        await expect(controller.list(viewer,{})).rejects.toBeInstanceOf(ForbiddenException);
        await expect(controller.create(viewer,{})).rejects.toBeInstanceOf(ForbiddenException);
        await expect(controller.update(viewer,"person",{active:false})).rejects.toBeInstanceOf(ForbiddenException);
        await expect(controller.reset(viewer,"person",{password:"password123"})).rejects.toBeInstanceOf(ForbiddenException);
        expect(db.$transaction).not.toHaveBeenCalled();
    });
    it("creates a chosen role using a password hash and excludes credentials from output",async()=>{
        const {controller,user,auditLog}=fixture();
        await controller.create(admin,{username:" person ",displayName:"Person",role:"VIEWER",active:true,password:"password123"});
        const {data,select}=user.create.mock.calls[0][0];
        expect(data).toMatchObject({username:"person",role:"VIEWER",active:true});
        expect(await verify(data.passwordHash,"password123")).toBe(true);
        expect(select).not.toHaveProperty("passwordHash");
        expect(select).not.toHaveProperty("sessionVersion");
        expect(JSON.stringify(auditLog.create.mock.calls)).not.toContain("password123");
    });
    it("excludes the Matrix system account and clamps pagination",async()=>{
        const {controller,user}=fixture();
        const result=await controller.list(admin,{page:"9",pageSize:"50"});
        expect(result.page).toBe(1);
        expect(user.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{id:{not:MATRIX_ANONYMOUS_USER_ID}},skip:0,take:50}));
        await expect(controller.update(admin,MATRIX_ANONYMOUS_USER_ID,{active:false})).rejects.toBeInstanceOf(NotFoundException);
        await expect(controller.reset(admin,MATRIX_ANONYMOUS_USER_ID,{password:"password123"})).rejects.toBeInstanceOf(NotFoundException);
    });
    it("prevents self-demotion and disabling the last active admin",async()=>{
        const {controller,user}=fixture();
        await expect(controller.update(admin,"admin",{role:"VIEWER"})).rejects.toBeInstanceOf(ForbiddenException);
        await expect(controller.update(admin,"admin",{active:false})).rejects.toBeInstanceOf(ForbiddenException);
        user.count.mockResolvedValue(0);
        await expect(controller.update(admin,"person",{active:false})).rejects.toBeInstanceOf(ConflictException);
        expect(user.update).not.toHaveBeenCalled();
    });
    it("revokes sessions only for role/status changes and password reset",async()=>{
        const {controller,user,auditLog}=fixture();
        await controller.update(admin,"person",{displayName:"Changed"});
        expect(user.update.mock.calls[0][0].data).not.toHaveProperty("sessionVersion");
        await controller.update(admin,"person",{role:"REVIEWER"});
        expect(user.update.mock.calls[1][0].data).toMatchObject({role:"REVIEWER",sessionVersion:{increment:1}});
        await controller.update(admin,"person",{active:false});
        expect(user.update.mock.calls[2][0].data).toMatchObject({active:false,sessionVersion:{increment:1}});
        await controller.reset(admin,"person",{password:"password456"});
        expect(user.update.mock.calls[3][0].data).toMatchObject({sessionVersion:{increment:1}});
        expect(JSON.stringify(auditLog.create.mock.calls)).not.toContain("password456");
    });
});
