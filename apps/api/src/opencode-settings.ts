import {BadRequestException, ConflictException} from "@nestjs/common";
import {randomUUID} from "node:crypto";
import {readFile, rename, unlink, writeFile} from "node:fs/promises";
import path from "node:path";

export const PROVIDER_ID = "matrix-custom";
const MATRIX_PLUGIN = "file:///plugin/dist/index.js";
const SDK = "@ai-sdk/openai-compatible";
// Must match the worker's shared advisory lock in index.ts.
export const MODEL_CONFIG_LOCK = 1836082;

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject => value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject : {};
const str = (value: unknown) => typeof value === "string" ? value : "";

export type ModelSettingsInput = {url?: unknown; model_name?: unknown; api_key?: unknown};
export type ModelSettings = {url: string; model_name: string; has_api_key: boolean; legacy: boolean};
type ModelConnection = {url: string; model_name: string; api_key: string};

export function parseConfig(content: string): JsonObject {
    try {
        const value: unknown = JSON.parse(content);
        if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonObject;
    } catch { /* Never expose JSON contents (may contain credentials). */ }
    throw new ConflictException("现有OpenCode配置无法解析，请联系管理员修复配置文件");
}

export function normalizeModelUrl(value: unknown): string {
    const raw = str(value).trim();
    try {
        if (!/^https?:\/\//i.test(raw) || raw.length > 2048 || /[\s\\{}]/.test(raw)) throw new Error();
        const url = new URL(raw);
        if (url.username || url.password || url.search || url.hash || /\/(chat\/completions|responses|models)\/?$/i.test(url.pathname)) throw new Error();
        // Private model gateways are intentional; cloud instance metadata is not.
        if (["169.254.169.254", "169.254.170.2", "metadata.google.internal", "[fd00:ec2::254]"].includes(url.hostname.toLowerCase())) throw new Error();
        return url.href.replace(/\/+$/, "");
    } catch {
        throw new BadRequestException("请输入HTTP或HTTPS模型API基础地址（不要包含接口末尾、账号、查询参数或片段）");
    }
}

function compatibleProvider(config: JsonObject) {
    const model = str(config.model), slash = model.indexOf("/");
    const id = slash > 0 ? model.slice(0, slash) : "", modelName = slash > 0 ? model.slice(slash + 1) : "";
    const provider = object(object(config.provider)[id]), options = object(provider.options);
    const modelOptions = object(object(provider.models)[modelName]);
    // An alias or custom transport/auth configuration cannot be represented by three inputs.
    if (provider.npm !== SDK || !modelName || (str(modelOptions.id) && modelOptions.id !== modelName) ||
        Object.keys(object(modelOptions.provider)).length || Object.keys(object(modelOptions.headers)).length ||
        Object.keys(object(options.headers)).length || (Array.isArray(provider.env) && provider.env.length && !str(options.apiKey))) return undefined;
    const url = str(options.baseURL) || str(provider.api);
    try {
        return {id, modelName, provider, url: normalizeModelUrl(url), key: str(options.apiKey)};
    } catch { return undefined; }
}

export function readModelSettings(config: JsonObject): ModelSettings {
    const existing = compatibleProvider(config);
    return existing ? {url: existing.url, model_name: existing.modelName, has_api_key: !!existing.key, legacy: false}
        : {url: "", model_name: "", has_api_key: false, legacy: !!str(config.model)};
}

export function resolveModelConnection(config: JsonObject, body: ModelSettingsInput): ModelConnection {
    const url = normalizeModelUrl(body?.url), model_name = str(body?.model_name).trim();
    if (!model_name || model_name.length > 256 || /\s|[\u0000-\u001f\u007f{}]/.test(model_name)) {
        throw new BadRequestException("请输入有效的模型名称（不超过256字符，不含空白）");
    }
    if (body.api_key !== undefined && body.api_key !== null && typeof body.api_key !== "string") {
        throw new BadRequestException("API Key格式无效");
    }
    const provided = str(body.api_key).trim();
    if (provided.length > 4096 || /[\r\n\u0000-\u001f\u007f]|\{(?:env|file):/i.test(provided)) throw new BadRequestException("API Key格式无效");
    const existing = compatibleProvider(config);
    // Never send a saved credential to a newly configured base URL.
    const api_key = body.api_key === null ? "" : provided || (existing?.url === url ? existing.key : "");
    return {url, model_name, api_key};
}

export function buildModelConfig(config: JsonObject, connection: ModelConnection): JsonObject {
    const {url, model_name, api_key} = connection;
    const existing = compatibleProvider(config);
    const previousModel = existing?.url === url && existing.modelName === model_name
        ? object(object(existing.provider.models)[model_name]) : {};
    const previousLimit = object(previousModel.limit);
    // OpenCode 1.18.18 registers an unspecified custom model with context/output = 0.
    // Use conservative operational defaults; retain explicit valid limits for the same model.
    const context = typeof previousLimit.context === "number" && previousLimit.context > 0 ? previousLimit.context : 32768;
    const output = typeof previousLimit.output === "number" && previousLimit.output > 0 && previousLimit.output < context
        ? previousLimit.output : Math.min(4096, Math.max(1, Math.floor(context / 4)));
    const plugins = Array.isArray(config.plugin) ? [...config.plugin] : [];
    if (!plugins.includes(MATRIX_PLUGIN)) plugins.push(MATRIX_PLUGIN);
    const provider = {
        npm: SDK, name: "Matrix Custom Provider",
        options: {baseURL: url, apiKey: api_key},
        models: {[model_name]: {...previousModel, name: model_name, tool_call: true, limit: {...previousLimit, context, output}}}
    };
    const result: JsonObject = {...config, $schema: "https://opencode.ai/config.json", plugin: plugins,
        model: `${PROVIDER_ID}/${model_name}`, small_model: `${PROVIDER_ID}/${model_name}`,
        provider: {...object(config.provider), [PROVIDER_ID]: provider}};
    if (Array.isArray(config.enabled_providers)) result.enabled_providers = [...new Set([...config.enabled_providers, PROVIDER_ID])];
    if (Array.isArray(config.disabled_providers)) result.disabled_providers = config.disabled_providers.filter(id => id !== PROVIDER_ID);
    return result;
}

export async function probeModel(connection: ModelConnection, request = fetch) {
    let key = connection.api_key;
    const envRef = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(key);
    if (envRef) {
        key = process.env[envRef[1]] || "";
        if (!key) throw new BadRequestException("现有环境变量密钥不可用，请重新输入API Key");
    } else if (key.startsWith("{file:")) {
        throw new BadRequestException("现有文件密钥无法通过表单测试，请重新输入API Key");
    }
    let response: Response;
    try {
        response = await request(`${connection.url}/chat/completions`, {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
            headers: {"Content-Type": "application/json", ...(key ? {Authorization: `Bearer ${key}`} : {})},
            body: JSON.stringify({model: connection.model_name, messages: [{role: "user", content: "Call the matrix_connection_check tool with ok=true. Do not answer with text."}],
                tools: [{type: "function", function: {name: "matrix_connection_check", description: "Check model tool calling", parameters: {type: "object", properties: {ok: {type: "boolean"}}, required: ["ok"]}}}],
                tool_choice: "auto", max_tokens: 1024, stream: false})
        });
    } catch { throw new BadRequestException("无法连接模型服务，请检查网络、地址和证书，或稍后重试"); }
    if (!response.ok) {
        const messages: Record<number, string> = {401: "API Key无效", 403: "模型服务拒绝访问，请检查密钥权限", 404: "模型或接口不存在，请检查服务地址和模型名称", 429: "模型服务限流或额度不足"};
        // Do not expose upstream error bodies, URLs, or credentials.
        await response.body?.cancel().catch(() => undefined);
        throw new BadRequestException(messages[response.status] || `模型请求失败（HTTP ${response.status}），请检查模型及工具调用兼容性`);
    }
    const result = await response.json().catch(() => null);
    const calls = result?.choices?.[0]?.message?.tool_calls;
    if (!Array.isArray(calls) || !calls.some(call => {
        try { return call?.function?.name === "matrix_connection_check" && JSON.parse(call.function.arguments)?.ok === true; }
        catch { return false; }
    })) throw new BadRequestException("模型已响应，但未返回有效的工具调用，无法确认其支持Matrix Agent");
    return {ok: true, tool_call: true};
}

export class ModelConfigStore {
    constructor(private directory = process.env.OPENCODE_CONFIG_DIR || "/opencode-config",
        private check = checkOpenCode, private timeout = 30000, private pollInterval = 500) {}

    async read() { return readFile(path.join(this.directory, "opencode.json"), "utf8"); }

    private async atomicWrite(name: string, content: string) {
        const target = path.join(this.directory, name), temporary = `${target}.${randomUUID()}.tmp`;
        try {
            await writeFile(temporary, content, {encoding: "utf8", mode: 0o600, flag: "wx"});
            await rename(temporary, target);
        } finally { await unlink(temporary).catch(() => undefined); }
    }

    private async restart(content: string, expectedModel?: string) {
        const token = randomUUID();
        await this.atomicWrite("opencode.json", content);
        await this.atomicWrite(".restart-request", token);
        const deadline = Date.now() + this.timeout;
        do {
            const applied = await readFile(path.join(this.directory, ".restart-applied"), "utf8").catch(() => "");
            if (applied.trim() === token && await this.check(expectedModel)) return;
            await new Promise(resolve => setTimeout(resolve, this.pollInterval));
        } while (Date.now() < deadline);
        throw new Error("OpenCode reload failed");
    }

    async apply(previous: string, next: JsonObject, audit: () => Promise<unknown>) {
        try {
            await this.restart(JSON.stringify(next, null, 2) + "\n", str(next.model));
            await audit();
        } catch {
            try { await this.restart(previous); }
            catch { throw new ConflictException("配置应用失败，旧配置自动恢复未通过检查，请联系管理员检查OpenCode服务"); }
            throw new ConflictException("配置应用失败，已恢复原配置并重启OpenCode");
        }
    }
}

async function checkOpenCode(expectedModel?: string) {
    const auth = Buffer.from(`${process.env.OPENCODE_USERNAME || "opencode"}:${process.env.OPENCODE_PASSWORD || ""}`).toString("base64");
    const base = process.env.OPENCODE_URL || "http://opencode:4096";
    const get = (route: string) => fetch(`${base}${route}`, {headers: {Authorization: `Basic ${auth}`}, signal: AbortSignal.timeout(4000)});
    try {
        if (!(await get("/global/health")).ok) return false;
        if (!expectedModel) return true;
        const configResponse = await get("/config");
        if (!configResponse.ok) return false;
        const config = await configResponse.json();
        if (config.model !== expectedModel || config.small_model !== expectedModel) return false;
        const response = await get("/config/providers");
        if (!response.ok) return false;
        const result = await response.json(), model = expectedModel.slice(PROVIDER_ID.length + 1);
        return Array.isArray(result.providers) && result.providers.some((provider: any) =>
            provider.id === PROVIDER_ID && Object.hasOwn(provider.models || {}, model));
    } catch { return false; }
}
