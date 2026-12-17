import {expect, it} from "vitest";
import {ApiError} from "../src/api";
import {dynamicTraceFeedback} from "../src/dynamicTraceFeedback";

it.each(["MATRIX_PROJECT_UNBOUND", "MATRIX_DESIGN_NOT_PUBLISHED", "TC_CONFLICT"])("offers refresh for %s", error_code => {
    const error = new ApiError("提示", error_code === "TC_CONFLICT" ? 409 : 404, {error_code});
    expect(dynamicTraceFeedback(error)).toEqual({message: "提示", warning: true, action: "刷新"});
});

it.each(["TC_BAD_REQUEST", "TC_NOT_FOUND", "TC_SERVICE_ERROR", "TC_TIMEOUT", "TC_NETWORK_ERROR",
    "TC_INVALID_RESPONSE"])("shows a retryable error for %s", error_code => {
    expect(dynamicTraceFeedback(new ApiError("失败原因", 502, {error_code})))
        .toEqual({message: "失败原因", warning: false, action: "重试"});
});

it("does not expose unknown errors", () => {
    for (const error of [new Error("private"), new ApiError("private", 502, {error_code: "unknown"})]) {
        expect(dynamicTraceFeedback(error)).toEqual({message: "动态用例追溯数据获取失败，请稍后重试", warning: false, action: "重试"});
    }
});
