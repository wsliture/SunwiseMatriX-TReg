import {ApiError} from "./api";

const warnings = new Set(["MATRIX_PROJECT_UNBOUND", "MATRIX_DESIGN_NOT_PUBLISHED", "TC_CONFLICT"]);
const errors = new Set(["TC_BAD_REQUEST", "TC_NOT_FOUND", "TC_SERVICE_ERROR", "TC_TIMEOUT",
    "TC_NETWORK_ERROR", "TC_INVALID_RESPONSE"]);

export function dynamicTraceFeedback(error: unknown) {
    const code = error instanceof ApiError ? error.details?.error_code : undefined;
    if (error instanceof ApiError && typeof code === "string") {
        if (warnings.has(code)) return {message: error.message, warning: true, action: "刷新"};
        if (errors.has(code)) return {message: error.message, warning: false, action: "重试"};
    }
    return {message: "动态用例追溯数据获取失败，请稍后重试", warning: false, action: "重试"};
}
