import {expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Login} from "../src/Login";

it("renders the branded login, account fields and submit action without a remember-account option", () => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={["/login"]}>
        <QueryClientProvider client={new QueryClient()}><Login/></QueryClientProvider>
    </MemoryRouter>);

    expect(html).toContain("sunwise-logo.svg");
    expect(html).toContain("TReg-logo.png");
    expect(html).toContain("天测 SunwiseMatriX TReg");
    expect(html).toContain("测试需求智能生成工具");
    expect(html).toContain("账号登录");
    expect(html).toMatch(/autocomplete="username"/i);
    expect(html).toMatch(/autocomplete="current-password"/i);
    expect(html).toContain('type="password"');
    expect(html).toContain('type="submit"');
    expect(html).toContain("如需开通账号，请联系管理员");
    expect(html).not.toContain("记住账号");
    expect(html).not.toContain('type="checkbox"');
});
