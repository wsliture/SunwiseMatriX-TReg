import {describe, expect, it} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ProjectsPage, dashboardProjectMenuItems, projectCoverageText, type DashboardProject} from "../src/ProjectsPage";
import {projectHeadingHint} from "../src/ProjectEditorModal";
import {eventLevel, formatExecutionTimestamp, matchesExecutionLog} from "../src/ExecutionLogDrawer";

describe("project dashboard presentation", () => {
    it("preserves the highlighted DOCX heading requirement for the shared create/edit form", () => {
        expect(projectHeadingHint).toBe('所有的DOCX文档标题的样式都必须改为 "标题1", "标题2", "标题N"');
    });
    it("does not misrepresent missing coverage as zero", () => {
        const base = {coverage: null, dashboardStatus: "PENDING", currentActivity: null} as DashboardProject;
        expect(projectCoverageText(base)).toBe("—");
        expect(projectCoverageText({...base, coverage: 0})).toBe("0.0%");
        expect(projectCoverageText({...base, coverage: 92.5})).toBe("92.5%");
        expect(projectCoverageText({...base, dashboardStatus: "QUEUED", currentActivity: {type: "GENERATION", status: "QUEUED", progress: 0}})).toBe("—");
        expect(projectCoverageText({...base, dashboardStatus: "CANCELLED", currentActivity: {type: "GENERATION", status: "CANCELLED", progress: 63}})).toBe("—");
        expect(projectCoverageText({...base, dashboardStatus: "RUNNING", currentActivity: {type: "GENERATION", status: "RUNNING", progress: 63}})).toBe("待统计");
    });
    it("renders a native stretched workbench link for cards and lists without nesting action buttons", () => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "admin", username: "admin", role: "ADMIN"});
        const project: DashboardProject = {
            id: "p1", name: "Matrix 联调项目", source: "MANUAL", sourceVersion: 1, status: "READY_FOR_REVIEW",
            dashboardStatus: "SUCCEEDED", createdAt: "2026-12-07T07:48:49Z", updatedAt: "2026-12-07T07:48:49Z",
            currentActivity: null, latestRun: null, hasHistory: true, requirementCount: 200, coverage: 100
        };
        qc.setQueryData(["projects", "dashboard", "Matrix", "SUCCEEDED", 2, 50], {
            items: [project], total: 51, page: 2, pageSize: 50,
            statistics: {total: 51, running: 0, completed: 51, stopped: 0, failed: 0}
        });
        const render = (view: string) => renderToStaticMarkup(createElement(QueryClientProvider, {client: qc},
            createElement(MemoryRouter, {initialEntries: ["/?q=Matrix&status=SUCCEEDED&page=2&pageSize=50" + view]}, createElement(ProjectsPage))));
        try {
            const card = render("");
            expect(card).toContain('class="browse-link dashboard-project-name dashboard-project-card-link"');
            expect(card).toMatch(/<a[^>]+href="\/projects\/p1\/review\?q=Matrix&amp;status=SUCCEEDED&amp;page=2&amp;pageSize=50&amp;entry=dashboard"[^>]*><span>Matrix 联调项目<\/span><\/a>/);
            expect(card).toContain('共 51 个项目');
            expect(card).toContain('50 条/页');
            expect(card).toMatch(/<button[^>]*>[\s\S]*?执行日志[\s\S]*?<\/button>/);
            expect(card).toContain('aria-label="Matrix 联调项目 更多操作"');
            expect(card).not.toMatch(/<a[^>]*dashboard-project-card-link[^>]*>[^<]*<button/);
            const list = render("&view=list");
            expect(list).not.toContain("dashboard-project-card-link");
            expect(list).toContain('href="/projects/p1/review?q=Matrix&amp;status=SUCCEEDED&amp;page=2&amp;pageSize=50&amp;view=list&amp;entry=dashboard"');
            expect(list).toContain('aria-label="Matrix 联调项目 更多操作"');
        } finally {qc.clear();}
    });
    it("opens not-yet-generated Matrix projects in the workbench and hides the empty menu for read-only viewers", () => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "viewer", username: "viewer", role: "VIEWER"});
        const project: DashboardProject = {
            id: "p2", name: "待生成项目", source: "MATRIX", sourceVersion: 1, status: "PENDING_GENERATION",
            dashboardStatus: "PENDING", createdAt: "2026-12-07T07:48:49Z", updatedAt: "2026-12-07T07:48:49Z",
            currentActivity: null, latestRun: null, hasHistory: false, requirementCount: null, coverage: null
        };
        qc.setQueryData(["projects", "dashboard", "", "", 1, 20], {
            items: [project], total: 1, page: 1, pageSize: 20,
            statistics: {total: 1, running: 0, completed: 0, stopped: 0, failed: 0}
        });
        try {
            const html = renderToStaticMarkup(createElement(QueryClientProvider, {client: qc},
                createElement(MemoryRouter, null, createElement(ProjectsPage))));
            expect(html).toContain('href="/projects/p2/review?entry=dashboard"');
            expect(html).toContain('20 条/页');
            expect(html).not.toContain('aria-label="待生成项目 更多操作"');
            expect(html).not.toContain("开始执行");
        } finally {qc.clear();}
    });
    it("offers only authorized edit and delete menu items, retaining busy-state protection", () => {
        const project = {source: "MANUAL", dashboardStatus: "PENDING"} as DashboardProject;
        expect(dashboardProjectMenuItems(project, "ADMIN").map(item => item?.key)).toEqual(["edit", "delete"]);
        expect(dashboardProjectMenuItems(project, "REVIEWER").map(item => item?.key)).toEqual(["edit"]);
        expect(dashboardProjectMenuItems(project, "VIEWER")).toEqual([]);
        expect(dashboardProjectMenuItems({...project, source: "MATRIX"}, "REVIEWER")).toEqual([]);
        expect(dashboardProjectMenuItems({...project, source: "MATRIX"}, "ADMIN").map(item => item?.key)).toEqual(["delete"]);
        expect(dashboardProjectMenuItems({...project, dashboardStatus: "RUNNING"}, "ADMIN")).toMatchObject([{key: "edit", disabled: true}, {key: "delete", disabled: true}]);
    });
    it("classifies execution log event levels", () => {
        const event = {id: "1", createdAt: "", payload: {}, type: "run.started"};
        expect(eventLevel(event)).toBe("INFO");
        expect(eventLevel({...event, type: "run.warning"})).toBe("WARN");
        expect(eventLevel({...event, type: "run.failed"})).toBe("ERROR");
    });
    it("uses complete zero-padded local timestamps and supports date, time and level filtering across days", () => {
        const first = {id: "1", createdAt: new Date(2026, 8, 9, 23, 59, 58).toISOString(), payload: {}, type: "run.started"};
        const next = {...first, id: "2", createdAt: new Date(2026, 8, 10, 0, 0, 4).toISOString(), type: "run.failed"};
        expect(formatExecutionTimestamp(first.createdAt)).toBe("2026-09-09 23:59:58");
        expect(formatExecutionTimestamp(next.createdAt)).toBe("2026-09-10 00:00:04");
        expect(formatExecutionTimestamp("not-a-date")).toBe("—");
        expect(matchesExecutionLog(first, "2026-09-10", "")).toBe(false);
        expect(matchesExecutionLog(next, "2026-09-10", "ERROR")).toBe(true);
        expect(matchesExecutionLog(next, "00:00:04", "INFO")).toBe(false);
        expect(matchesExecutionLog(next, " 00:00:04 ", "ERROR")).toBe(true);
    });
});
