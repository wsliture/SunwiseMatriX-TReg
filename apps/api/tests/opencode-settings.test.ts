import {afterEach, describe, expect, it, vi} from "vitest";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {buildModelConfig, ModelConfigStore, normalizeModelUrl, parseConfig, probeModel, readModelSettings,
    resolveModelConnection} from "../src/opencode-settings.js";
import {SettingsController} from "../src/settings.js";

const legacy = {model: "opencode/big-pickle", plugin: ["file:///other.js"], permission: {read: "allow"}};
const input = {url: " https://example.test/v1/ ", model_name: "org/model", api_key: "test-secret"};
const connection = resolveModelConnection(legacy, input);
const configured = buildModelConfig(legacy, connection);

describe("structured model settings", () => {
    it("generates V1 custom provider config, preserves plugins and unrelated settings", () => {
        expect(configured).toMatchObject({model: "matrix-custom/org/model", small_model: "matrix-custom/org/model",
            permission: {read: "allow"}, plugin: ["file:///other.js", "file:///plugin/dist/index.js"],
            provider: {"matrix-custom": {npm: "@ai-sdk/openai-compatible", options: {baseURL: "https://example.test/v1", apiKey: "test-secret"},
                models: {"org/model": {name: "org/model", tool_call: true, limit: {context: 32768, output: 4096}}}}}});
        expect(readModelSettings(configured)).toEqual({url: "https://example.test/v1", model_name: "org/model", has_api_key: true, legacy: false});
        expect(JSON.stringify(readModelSettings(configured))).not.toContain("test-secret");
        expect(readModelSettings(legacy)).toEqual({url: "", model_name: "", has_api_key: false, legacy: true});
    });

    it("keeps the saved key only for the same endpoint, supports explicit removal and replacement", () => {
        expect(resolveModelConnection(configured, {...input, api_key: ""}).api_key).toBe("test-secret");
        expect(resolveModelConnection(configured, {...input, api_key: null}).api_key).toBe("");
        expect(resolveModelConnection(configured, {...input, api_key: "new"}).api_key).toBe("new");
        expect(resolveModelConnection(configured, {...input, url: "http://gateway.intra/v1", api_key: ""}).api_key).toBe("");
        expect(resolveModelConnection(legacy, {...input, api_key: ""}).api_key).toBe("");
    });

    it("keeps registered provider restrictions compatible with the selected model", () => {
        const next = buildModelConfig({...configured, enabled_providers: ["deepseek"], disabled_providers: ["matrix-custom", "other"]}, connection);
        expect(next.enabled_providers).toEqual(["deepseek", "matrix-custom"]);
        expect(next.disabled_providers).toEqual(["other"]);
        expect(next.plugin).toEqual(["file:///other.js", "file:///plugin/dist/index.js"]);
    });

    it.each(["file:///etc/passwd", "https://user:secret@example.test/v1", "https://example.test/v1?key=secret",
        "http://example.test/v1/chat/completions", "http://169.254.169.254", "http://example.test/#fragment"])("rejects unsuitable address %s", url => {
        expect(() => normalizeModelUrl(url)).toThrow();
    });
    it("validates input and does not echo malformed config", () => {
        expect(() => resolveModelConnection(legacy, {...input, model_name: "bad model"})).toThrow();
        expect(() => resolveModelConnection(legacy, {...input, api_key: 42})).toThrow();
        expect(() => resolveModelConnection(legacy, {...input, api_key: "{env:ADMIN_PASSWORD}"})).toThrow();
        expect(() => resolveModelConnection(legacy, undefined as any)).toThrow();
        expect(() => parseConfig('{"apiKey":"test-secret"')).toThrow("现有OpenCode配置无法解析");
    });
});

describe("model probe", () => {
    it("sends a synthetic tool call with the actual model ID and credentials", async () => {
        const send = vi.fn(async () => new Response(JSON.stringify({choices: [{message: {tool_calls: [{function: {name: "matrix_connection_check", arguments: '{"ok":true}'}}]}}]})));
        await expect(probeModel(connection, send as typeof fetch)).resolves.toEqual({ok: true, tool_call: true});
        expect(send).toHaveBeenCalledWith("https://example.test/v1/chat/completions", expect.objectContaining({redirect: "error", headers: {"Content-Type": "application/json", Authorization: "Bearer test-secret"}}));
        const body = JSON.parse((send.mock.calls as any)[0][1].body);
        expect(body.model).toBe("org/model");
        expect(body.tools[0].function.name).toBe("matrix_connection_check");
    });
    it("supports unauthenticated services and rejects missing tool calls", async () => {
        const send = vi.fn(async () => new Response(JSON.stringify({choices: [{message: {content: "ok"}}]})));
        await expect(probeModel({...connection, api_key: ""}, send as typeof fetch)).rejects.toThrow("工具调用");
        expect((send.mock.calls as any)[0][1].headers).toEqual({"Content-Type": "application/json"});
    });
    it.each([[401, "API Key无效"], [404, "模型或接口不存在"], [429, "限流或额度不足"]] as const)("sanitizes upstream %s failures", async (status, message) => {
        await expect(probeModel(connection, async () => new Response("test-secret", {status}))).rejects.toThrow(message);
    });
});

describe("configuration apply and rollback", () => {
    const dirs: string[] = [];
    const timers: ReturnType<typeof setInterval>[] = [];
    afterEach(async () => {
        timers.splice(0).forEach(clearInterval);
        await Promise.all(dirs.splice(0).map(dir => rm(dir, {recursive: true, force: true})));
    });
    async function setup() {
        const dir = await mkdtemp(path.join(tmpdir(), "matrix-model-settings-"));
        dirs.push(dir);
        const before = JSON.stringify(legacy);
        await writeFile(path.join(dir, "opencode.json"), before);
        // Simulate the entrypoint acknowledging each reload request.
        timers.push(setInterval(() => {void readFile(path.join(dir, ".restart-request"), "utf8")
            .then(token => writeFile(path.join(dir, ".restart-applied"), token)).catch(() => undefined);}, 5));
        return {dir, before};
    }
    it("applies only after restart acknowledgement and verification", async () => {
        const {dir, before} = await setup();
        const check = vi.fn(async () => true), audit = vi.fn(async () => undefined);
        await new ModelConfigStore(dir, check, 500, 10).apply(before, configured, audit);
        expect(check).toHaveBeenCalledWith("matrix-custom/org/model");
        expect(audit).toHaveBeenCalledOnce();
        expect(parseConfig(await readFile(path.join(dir, "opencode.json"), "utf8"))).toEqual(configured);
    });
    it("restores the exact original content when new configuration fails", async () => {
        const {dir, before} = await setup();
        const audit = vi.fn(async () => undefined);
        await expect(new ModelConfigStore(dir, async expected => !expected, 100, 10).apply(before, configured, audit))
            .rejects.toThrow("已恢复原配置");
        expect(await readFile(path.join(dir, "opencode.json"), "utf8")).toBe(before);
        expect(audit).not.toHaveBeenCalled();
    });
});

describe("settings endpoint authorization and generation exclusion", () => {
    const admin = {user: {id: "admin", role: "ADMIN"}}, viewer = {user: {role: "REVIEWER"}};
    it("requires administrator permissions for all three operations", async () => {
        const controller = new SettingsController({} as any);
        await expect(controller.getOpenCode(viewer)).rejects.toThrow("仅管理员");
        await expect(controller.testOpenCode(viewer, input)).rejects.toThrow("仅管理员");
        await expect(controller.updateOpenCode(viewer, input)).rejects.toThrow("仅管理员");
    });
    it("rejects concurrent saves and active generation before any model request", async () => {
        const tx = {$queryRaw: vi.fn().mockResolvedValue([{locked: false}]), phase2Run: {count: vi.fn().mockResolvedValue(1)}};
        const controller = new SettingsController({$transaction: (cb: any) => cb(tx)} as any);
        await expect(controller.updateOpenCode(admin, input)).rejects.toThrow("正在应用");
        expect(tx.phase2Run.count).not.toHaveBeenCalled();
        tx.$queryRaw.mockResolvedValue([{locked: true}]);
        await expect(controller.updateOpenCode(admin, input)).rejects.toThrow("正在排队或运行");
    });
});
