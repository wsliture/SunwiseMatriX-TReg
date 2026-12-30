import {hash} from "argon2";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {AuthController, AuthGuard, AuthService} from "../src/auth.js";

describe("simple access-token authentication", () => {
    beforeEach(() => { vi.stubEnv("COOKIE_NAME", undefined); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it.each(["", "   "])("uses the default cookie for a blank name %j", name => {
        vi.stubEnv("COOKIE_NAME", name);
        const response = {clearCookie: vi.fn()};
        new AuthController({} as any).logout(response);
        expect(response.clearCookie).toHaveBeenCalledWith("access_token", expect.objectContaining({path: "/"}));
    });

    it("uses only the configured cookie for login, authentication and session cleanup", async () => {
        vi.stubEnv("COOKIE_NAME", " matrix_b_access_token ");
        const passwordHash = await hash("password123");
        const db = {user: {findUnique: vi.fn().mockResolvedValue({
            id: "user-b", username: "reviewer", role: "REVIEWER", passwordHash, active:true, sessionVersion:0
        }) , updateMany:vi.fn().mockResolvedValue({count:1})}} as any;
        const auth = new AuthService(db);
        const controller = new AuthController(auth);
        const response = {setCookie: vi.fn(), clearCookie: vi.fn()};
        await controller.login({username: "reviewer", password: "password123"}, response);
        expect(response.setCookie).toHaveBeenCalledWith("matrix_b_access_token", expect.any(String),
            expect.objectContaining({path: "/", httpOnly: true}));
        const token = response.setCookie.mock.calls[0][1];
        const guard = new AuthGuard(db);
        const request = {url: "/api/private", cookies: {
            access_token: "invalid", matrix_a_access_token: "invalid", matrix_b_access_token: token
        }};
        const context = {getClass: () => AuthController, getHandler: () => controller.changePassword,
            switchToHttp: () => ({getRequest: () => request})} as any;
        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(request).toHaveProperty("user.id", "user-b");
        Object.assign(request, {cookies: {access_token: token, matrix_a_access_token: token}});
        await expect(guard.canActivate(context)).rejects.toThrow("Unauthorized");

        controller.logout(response);
        vi.spyOn(auth, "changePassword").mockResolvedValue({ok: true});
        await controller.changePassword(request, {currentPassword: "password123", newPassword: "newpassword"}, response);
        expect(response.clearCookie).toHaveBeenCalledTimes(2);
        for (const call of [1, 2]) {
            expect(response.clearCookie).toHaveBeenNthCalledWith(call, "matrix_b_access_token",
                expect.objectContaining({path: "/"}));
        }
    });

    it("logs in without creating server-side refresh-token state", async () => {
        const passwordHash = await hash("password123");
        const db = {
            user: {findUnique: vi.fn().mockResolvedValue({
                id: "user-1", username: "reviewer", role: "REVIEWER", passwordHash, active:true, sessionVersion:0
            }) , updateMany:vi.fn().mockResolvedValue({count:1})}
        } as any;

        const result = await new AuthService(db).login("reviewer", "password123");

        expect(result.user).toEqual({id: "user-1", username: "reviewer", role: "REVIEWER"});
        expect(result.access).toEqual(expect.any(String));
        expect(result).not.toHaveProperty("refresh");
        expect(result).not.toHaveProperty("rememberMe")
    });

    it("sets only the seven-day access cookie on login", async () => {
        const auth = {login: vi.fn().mockResolvedValue({
            user: {id: "user-1", username: "reviewer", role: "REVIEWER"}, access: "access-token"
        })} as any;
        const response = {setCookie: vi.fn()};

        const result = await new AuthController(auth).login({username: "reviewer", password: "password123"}, response);

        expect(auth.login).toHaveBeenCalledWith("reviewer", "password123");
        expect(response.setCookie).toHaveBeenCalledTimes(1);
        expect(response.setCookie).toHaveBeenCalledWith("access_token", "access-token", expect.objectContaining({
            httpOnly: true, path: "/", maxAge: 7 * 24 * 60 * 60
        }));
        expect(result).toEqual({id: "user-1", username: "reviewer", role: "REVIEWER"})
    });

    it("does not expose a refresh endpoint and logs out without service state", () => {
        expect("refresh" in AuthController.prototype).toBe(false);
        const response = {clearCookie: vi.fn()};
        const result = new AuthController({} as any).logout(response);

        expect(response.clearCookie).toHaveBeenCalledTimes(1);
        expect(response.clearCookie).toHaveBeenCalledWith("access_token", expect.objectContaining({path: "/"}));
        expect(result).toEqual({ok: true})
    });

    it("changes the password with an audit record and session version revocation", async () => {
        const passwordHash = await hash("password123");
        const update = vi.fn().mockResolvedValue({});
        const auditCreate = vi.fn().mockResolvedValue({});
        const transaction = vi.fn().mockResolvedValue([]);
        const db = {
            user: {findUniqueOrThrow: vi.fn().mockResolvedValue({id: "user-1", passwordHash,active:true,sessionVersion:0}), update},
            auditLog: {create: auditCreate},
            $transaction: transaction
        } as any;

        await expect(new AuthService(db).changePassword("user-1", "password123", "new-password123"))
            .resolves.toEqual({ok: true});

        expect(update).toHaveBeenCalledOnce();
        expect(update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({sessionVersion:{increment:1}})}));
        expect(auditCreate).toHaveBeenCalledWith({data: {
            userId: "user-1", action: "PASSWORD_CHANGED", resourceType: "User", resourceId: "user-1"
        }});
        expect(transaction.mock.calls[0][0]).toHaveLength(2)
    });

    it("loads the current user by the id already verified by the guard", async () => {
        const findUniqueOrThrow = vi.fn().mockResolvedValue({id: "user-1", username: "reviewer", role: "REVIEWER"});
        const service = new AuthService({user: {findUniqueOrThrow}} as any);

        await service.current("user-1");

        expect(findUniqueOrThrow).toHaveBeenCalledWith({
            where: {id: "user-1"}, select: {id: true, username: true, role: true}
        })
    })
    it("revokes old tokens for role changes, password resets, and disabled accounts", async () => {
        const user = {id:"person",username:"person",role:"REVIEWER",active:true,sessionVersion:0,passwordHash:await hash("password123")};
        const db = {user:{findUnique:vi.fn(async()=>user),updateMany:vi.fn().mockResolvedValue({count:1})}} as any;
        const auth = new AuthService(db), guard = new AuthGuard(db);
        const {access} = await auth.login("person","password123");
        const request = {method:"GET",url:"/api/projects",cookies:{access_token:access}};
        const context = {getClass:()=>AuthController,getHandler:()=>AuthController.prototype.logout,switchToHttp:()=>({getRequest:()=>request})} as any;
        await expect(guard.canActivate(context)).resolves.toBe(true);
        user.sessionVersion++;
        await expect(guard.canActivate(context)).rejects.toThrow();
        user.sessionVersion=0;user.role="VIEWER";
        await expect(guard.canActivate(context)).rejects.toThrow();
        user.role="REVIEWER";user.active=false;
        await expect(guard.canActivate(context)).rejects.toThrow();
        await expect(auth.login("person","password123")).rejects.toThrow();
    });
    it("allows viewers to read and change their own password, but not mutate project data", async () => {
        const user={id:"viewer",username:"viewer",role:"VIEWER",active:true,sessionVersion:0,passwordHash:await hash("password123")};
        const db={user:{findUnique:vi.fn(async()=>user),updateMany:vi.fn().mockResolvedValue({count:1})}} as any;
        const {access}=await new AuthService(db).login("viewer","password123");
        const guard=new AuthGuard(db);
        const request={method:"GET",url:"/api/projects",cookies:{access_token:access}};
        const context={getClass:()=>AuthController,getHandler:()=>AuthController.prototype.logout,switchToHttp:()=>({getRequest:()=>request})} as any;
        await expect(guard.canActivate(context)).resolves.toBe(true);
        request.method="POST";await expect(guard.canActivate(context)).rejects.toThrow();
        request.url="/api/auth/change-password";await expect(guard.canActivate(context)).resolves.toBe(true);
    });
});
