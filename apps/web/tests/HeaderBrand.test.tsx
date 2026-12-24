import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {AppHeader, HeaderBrand} from "../src/AppHeader";

const brandText = "测试需求智能生成工具 天测 SunwiseMatriX TReg";

it.each(["/", "/?filter=active"])("keeps the project list brand inert: %s", path => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><HeaderBrand/></MemoryRouter>);
    expect(html).toContain('<b class="header-brand app-header-brand"');
    expect(html).toContain(brandText);
    expect(html).toContain('alt="TReg"');
    expect(html).not.toMatch(/<a\s/);
});

it.each(["/settings", "/projects/p", "/projects/p/review", "/projects/p/requirement-diff"])("links the same brand to the project list: %s", path => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><HeaderBrand/></MemoryRouter>);
    expect(html).toContain('href="/"');
    expect(html).toContain('class="browse-link header-brand app-header-brand"');
    expect(html).toContain(brandText);
    expect(html).toContain('alt="TReg"');
});

describe("shared application header", () => {
    function renderHeader(path: string, contextual = false) {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "admin", username: "admin", role: "ADMIN"});
        try {
            return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>
                <AppHeader {...(contextual ? {backTo: "/projects/p", backLabel: "返回生成进度",
                    projectName: "超长项目名称用于验证页面上下文", actions: <button>测试操作</button>} : {})}/>
            </MemoryRouter></QueryClientProvider>);
        } finally {
            qc.clear();
        }
    }

    it.each(["/", "/settings", "/projects/p", "/projects/p/review", "/projects/p/requirement-diff"])("uses the same banner and account controls: %s", path => {
        const html = renderHeader(path);
        expect(html).toContain("header app-header");
        expect(html).toContain(brandText);
        expect(html).toContain('alt="TReg"');
        expect(html).toContain("帮助中心");
        expect(html).toContain("管理员");
        expect(html).not.toContain("app-header-has-context");
    });

    it("keeps the native back destination, project name and page actions separate from the brand", () => {
        const html = renderHeader("/projects/p/review", true);
        expect(html).toContain("app-header-has-context");
        expect(html).toContain('href="/projects/p"');
        expect(html).toContain("返回生成进度");
        expect(html).toContain("当前项目：超长项目名称用于验证页面上下文");
        expect(html).toContain('class="app-header-page-actions"');
        expect(html).toContain("测试操作");
    });
});
