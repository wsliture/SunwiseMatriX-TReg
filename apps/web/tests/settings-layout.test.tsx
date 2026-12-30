import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {SettingsModal, type SettingsTab} from "../src/SettingsModal";
import {SettingsPage} from "../src/SettingsPage";
import type {CurrentUser} from "../src/api";

const admin: CurrentUser = {id: "admin", username: "admin", role: "ADMIN"};

function renderSettings(tab: SettingsTab, user = admin) {
    const qc = new QueryClient();
    qc.setQueryData(["me"], user);
    qc.setQueryData(["opencode-config"], {url: "https://example.invalid/v1", model_name: "test", has_api_key: true, legacy: false});
    qc.setQueryData(["matrix-settings"], {callbackBase: "", dynamicTestBase: ""});
    try {
        return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/settings"]}>
            <SettingsModal inline open activeTab={tab} user={user} onTabChange={() => {}} onClose={() => {}}/>
        </MemoryRouter></QueryClientProvider>);
    } finally {qc.clear();}
}

describe("system settings layout", () => {
    it.each([
        ["password", "当前密码", "修改密码"],
        ["opencode", "模型服务地址", "保存并应用"], ["matrix", "Matrix 回调基地址", "保存配置"]
    ] as const)("uses a left-side category menu and vertical form for %s", (tab, field, action) => {
        const html = renderSettings(tab);
        expect(html).toContain("ant-tabs-left");
        expect(html).toContain("ant-form-vertical");
        expect(html).not.toContain("ant-form-horizontal");
        expect(html).toContain("settings-panel-title");
        expect(html).toContain("settings-form");
        expect(html).toContain("settings-actions");
        expect(html).toContain(field);
        expect(html).toContain(action);
    });

    it("places the platform field explanations below the controls", () => {
        const html = renderSettings("matrix");
        expect(html).toContain('<h2 class="settings-panel-title">SunwiseMatriX 平台配置</h2>');
        expect(html).toContain("ant-form-item-extra");
        expect(html).toContain("用于投递进度和结果。留空会暂停回调。");
        expect(html).toContain("用于获取动态测试用例。留空关闭动态用例追溯。");
    });

    it("keeps non-admin users limited to their password settings", () => {
        const html = renderSettings("password", {...admin, role: "VIEWER"});
        expect(html).toContain("修改密码");
        expect(html).not.toContain("添加用户");
        expect(html).not.toContain("模型配置");
        expect(html).not.toContain("SunwiseMatriX平台配置");
    });

    it("renders the management panel inside its shared page layout", () => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {...admin, role: "VIEWER"});
        try {
            const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/settings"]}><SettingsPage/></MemoryRouter></QueryClientProvider>);
            expect(html).toContain('class="management-settings"');
            expect(html).toContain('class="management-main management-main-settings"');
            expect(html).toContain("系统管理");
            expect(html).toContain("settings-form");
        } finally {qc.clear();}
    });
});
