import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter, Route, Routes} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ProjectLayout, ProjectRevisionFrame, ProjectWorkbenchFrame} from "../src/ProjectLayout";
import {overviewStatistics, ProjectOverview} from "../src/ProjectOverview";
import {validateRequirementUpload} from "../src/RequirementUploadModal";
import {projectArtifactsHref, revisionHistoryHref} from "../src/navigation";
import {RequirementDiffPage} from "../src/RequirementDiff";
import {ProjectArtifacts} from "../src/ProjectArtifacts";
import type {ReviewData, ReviewRecord} from "../src/api";

describe("project workspace", () => {
    it.each(["overview", "review", "history"] as const)("renders the three project navigation entries on %s", page => {
        const qc = new QueryClient();
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p/review?q=test&page=2&requirementId=r"]}>
            <ProjectLayout page={page} projectId="p" projectName="测试项目" status="READY_FOR_REVIEW"><div>body content</div></ProjectLayout>
        </MemoryRouter></QueryClientProvider>);
        expect(html).toContain("返回项目列表");
        expect(html).toContain('href="/?q=test&amp;page=2"');
        expect(html).toContain('href="/projects/p?q=test&amp;page=2"');
        expect(html).toContain('href="/projects/p/review?q=test&amp;page=2&amp;entry=dashboard"');
        expect(html).toContain('href="/projects/p/requirement-diff?q=test&amp;page=2&amp;entry=dashboard"');
        expect(html.indexOf("/projects/p/review?")).toBeLessThan(html.indexOf("/projects/p/requirement-diff?"));
        expect(html).toContain("修订历史");
        expect(html).not.toContain("/artifacts");
        if (page === "history") expect(html).toMatch(/href="\/projects\/p\/requirement-diff[^"\n]*"[^>]*class="[^"\n]*selected|class="[^"\n]*selected[^"\n]*"[^>]*href="\/projects\/p\/requirement-diff/);
        expect(html).toContain("测试项目");
        expect(html).toContain("已完成");
        expect(html).not.toContain("当前项目：");
        expect(html).not.toContain("第三方测试");
        expect(html).not.toContain("项目资料");
        expect(html).not.toContain("requirementId=r");
        qc.clear();
    });
    it("puts the project actions in the basic information card header and keeps the native workbench link", () => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "admin", username: "admin", role: "ADMIN"});
        qc.setQueryData(["project", "p"], {id: "p", name: "测试项目", source: "MANUAL", status: "READY_FOR_REVIEW", createdAt: "2026-12-24T08:00:00Z", runs: [{id: "run", status: "SUCCEEDED", progress: 100}], documents: []});
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p?q=test"]}><Routes><Route path="/projects/:id" element={<ProjectOverview/>}/></Routes></MemoryRouter></QueryClientProvider>);
        expect(html.match(/<h1>项目概览<\/h1>/g)).toHaveLength(1);
        expect(html.indexOf("project-layout-main")).toBeLessThan(html.indexOf("项目基本信息"));
        expect(html.indexOf("项目基本信息")).toBeLessThan(html.indexOf("执行日志"));
        expect(html.indexOf("执行日志")).toBeLessThan(html.indexOf("查看测试需求"));
        expect(html.indexOf("查看测试需求")).toBeLessThan(html.indexOf("project-info-table"));
        expect(html).toContain("project-overview-info-actions");
        expect(html).toContain("project-overview-review-button");
        expect(html).toContain('href="/projects/p/review?q=test&amp;entry=dashboard"');
        expect(html).toContain("重新执行");
        expect(html).not.toContain("生成详情");
        expect(html).not.toContain("查看项目基本信息、执行进度与生成结果");
        expect(html).not.toContain("第三方测试");
        qc.clear();
    });
    it("builds the artifacts route without stale chapter parameters", () => {
        expect(projectArtifactsHref("p/a", new URLSearchParams("page=3&chapter=4.1"))).toBe("/projects/p%2Fa/artifacts?page=3");
    });
    it.each(["overview", "review", "history", "artifacts"] as const)("renders the admin artifacts menu after revision history on %s", page => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "admin", username: "admin", role: "ADMIN"});
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p/review?q=test&page=2&debugFile=old.json"]}>
            <ProjectLayout page={page} projectId="p" projectName="测试项目" status="READY_FOR_REVIEW">body</ProjectLayout>
        </MemoryRouter></QueryClientProvider>);
        expect(html).toContain('href="/projects/p/artifacts?q=test&amp;page=2"');
        expect(html.indexOf("/projects/p/requirement-diff?")).toBeLessThan(html.indexOf("/projects/p/artifacts?"));
        if (page === "artifacts") {
            expect(html).toContain("<h1>生成工件</h1>");
            expect(html).toMatch(/class="[^"]*selected[^"]*"[^>]*href="\/projects\/p\/artifacts/);
        }
        expect(html).not.toContain("debugFile=old");
        qc.clear();
    });
    it("renders the artifact file tree and editor with the requested header and no static debug notices", () => {
        const qc = new QueryClient(), path = ".matrix/data/boundary.raw.json";
        qc.setQueryData(["me"], {id: "admin", username: "admin", role: "ADMIN"});
        qc.setQueryData(["project", "p"], {id: "p", name: "测试项目", status: "GENERATING", source: "MANUAL", runs: [{id: "r", status: "RUNNING"}]});
        qc.setQueryData(["debug-project-tree", "p"], {root: "/", children: [{path, name: "boundary.raw.json", type: "file"}]});
        qc.setQueryData(["debug-project-file", "p", path], {path, kind: "text", editable: true, deletable: true, size: 17, version: "v1", modifiedAt: "2026-12-24T08:00:00Z", content: "{}"});
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/projects/p/artifacts?q=test&debugFile=${encodeURIComponent(path)}`]}><Routes>
            <Route path="/projects/:id/artifacts" element={<ProjectArtifacts/>}/>
        </Routes></MemoryRouter></QueryClientProvider>);
        expect(html.match(/<h1>生成工件<\/h1>/g)).toHaveLength(1);
        expect(html).toContain("下载整个项目目录");
        expect(html).toContain("刷新");
        expect(html).toContain("debug-files-body");
        expect(html.indexOf("debug-files-tree")).toBeLessThan(html.indexOf("debug-file-editor"));
        expect(html).toContain("boundary.raw.json");
        expect(html).toContain("格式化 JSON");
        expect(html).toContain("保存");
        expect(html).toContain("删除");
        expect(html).not.toContain("项目文件调试器");
        expect(html).not.toContain("文件变化将实时同步");
        expect(html).not.toContain("直接修改磁盘产物不会自动刷新评审索引");
        expect(html).not.toContain("分析任务正在运行");
        qc.clear();
    });
    it.each(["REVIEWER", "VIEWER"])("does not expose artifact content or navigation to %s", role => {
        const qc = new QueryClient();
        qc.setQueryData(["me"], {id: "user", username: "user", role});
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p/artifacts"]}>
            <Routes><Route path="/projects/:id/artifacts" element={<ProjectArtifacts/>}/></Routes>
        </MemoryRouter></QueryClientProvider>);
        expect(html).not.toContain("debug-files-panel");
        expect(html).not.toContain("下载整个项目目录");
        qc.clear();
    });
    it("encodes a file deep link and keeps dashboard filters only", () => {
        expect(projectArtifactsHref("p/a", new URLSearchParams("q=demo&page=2&chapter=4.1&debugFile=old"), ".matrix/data/a b.json"))
            .toBe("/projects/p%2Fa/artifacts?q=demo&page=2&debugFile=.matrix%2Fdata%2Fa+b.json");
    });
    it("keeps dashboard filters in the history route without stale version, chapter or document selectors", () => {
        expect(revisionHistoryHref("p/a", new URLSearchParams("q=test&page=3&chapter=4.1&from=x&to=y&entityUid=old&documentId=doc"))).toBe("/projects/p%2Fa/requirement-diff?q=test&page=3&entry=dashboard");
    });
    it.each([{status: "GENERATING"}, {runStatus: "QUEUED"}, {historyDisabled: true}])("disables the history navigation while generation or publication is active: %j", props => {
        const qc = new QueryClient();
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><ProjectLayout projectId="p" page="review" {...props}>body</ProjectLayout></MemoryRouter></QueryClientProvider>);
        expect(html).not.toContain('href="/projects/p/requirement-diff');
        expect(html).toMatch(/aria-disabled="true"[^>]*title="生成或发布完成后可查看修订历史"/);
        qc.clear();
    });
    it("does not include project chrome in Matrix iframe mode", () => {
        const html = renderToStaticMarkup(<ProjectWorkbenchFrame projectId="p" projectName="测试项目" embedded><div>workbench content</div></ProjectWorkbenchFrame>);
        expect(html).toContain("review-shell");
        expect(html).toContain("workbench content");
        expect(html).not.toContain("app-header");
        expect(html).not.toContain("项目导航");
        expect(html).not.toContain("project-layout");
        const revision = renderToStaticMarkup(<ProjectRevisionFrame projectId="p" embedded><div>comparison content</div></ProjectRevisionFrame>);
        expect(revision).toContain("comparison content");
        expect(revision).not.toContain("app-header");
        expect(revision).not.toContain("项目导航");
    });
    it.each([false, true])("omits coverage status changes from the directory but retains coverage table comparison (onlyChanged=%s)", onlyChanged => {
        const qc = new QueryClient();
        const baseline = {id: "v1", sequence: 1, versionLabel: "V1", kind: "GENERATED_BASELINE", createdAt: "2026-12-24T08:00:00Z"};
        const published = {...baseline, id: "v2", sequence: 2, versionLabel: "V2", kind: "PUBLISHED"};
        const coverageChapter = (value: string) => ({artifact: "phase2-test-traceability.json", number: "6", title: "测试需求覆盖性说明",
            blocks: [{type: "table", columns: ["来源", "章节", "名称", "覆盖状态"], rows: [["需求规格说明", "1.1", "标识", value]],
                coverageRows: [{sourceRef: "primary::SRS-1.1", targetIds: []}]}]});
        qc.setQueryData(["project", "p"], {id: "p", name: "测试项目", source: "MANUAL", status: "READY_FOR_REVIEW", runs: [], documents: []});
        qc.setQueryData(["requirement-revisions", "p"], [baseline, published]);
        qc.setQueryData(["requirement-diff", "p", "v1", "v2"], {from: baseline, to: published, algorithmVersion: "1", summary: {}, changes: [], warnings: []});
        qc.setQueryData(["revision-document", "p", "v1"], {chapters: [coverageChapter("非测试需求项")], links: []});
        qc.setQueryData(["revision-document", "p", "v2"], {chapters: [coverageChapter("未覆盖")], links: []});
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/projects/p/requirement-diff?from=v1&to=v2&onlyChanged=${onlyChanged}`]}>
            <Routes><Route path="/projects/:id/requirement-diff" element={<RequirementDiffPage/>}/></Routes>
        </MemoryRouter></QueryClientProvider>);
        const directory = html.split('class="requirement-diff-directory"')[1].split("</aside>")[0];
        expect(directory).not.toContain("测试需求覆盖状态变化");
        expect(directory).not.toContain("1.1 标识");
        expect(directory).toContain("暂无可定位的变更");
        const documents = html.split('aria-label="版本对比文档"')[1];
        expect(documents).toContain("非测试需求项");
        expect(documents).toContain("未覆盖");
        expect(documents).not.toContain("当前筛选范围内没有可对比的变更");
        qc.clear();
    });
    it.each([false, true])("renders the existing history route in the project layout with saved revisions=%s", hasRevisions => {
        const qc = new QueryClient();
        const baseline = {id: "v1", sequence: 1, versionLabel: "V1", kind: "GENERATED_BASELINE", createdAt: "2026-12-24T08:00:00Z"};
        const published = {...baseline, id: "v2", sequence: 2, versionLabel: "V2", kind: "PUBLISHED"};
        qc.setQueryData(["project", "p"], {id: "p", name: "测试项目", source: "MANUAL", status: "READY_FOR_REVIEW", runs: [], documents: []});
        qc.setQueryData(["requirement-revisions", "p"], hasRevisions ? [baseline, published] : []);
        const html = renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/projects/p/requirement-diff?from=v1&to=v2&q=demo"]}><Routes><Route path="/projects/:id/requirement-diff" element={<RequirementDiffPage/>}/></Routes></MemoryRouter></QueryClientProvider>);
        expect(html.match(/<h1>修订历史<\/h1>/g)).toHaveLength(1);
        expect(html).toContain("project-layout-history");
        expect(html.indexOf("project-layout-main")).toBeLessThan(html.indexOf("requirement-diff-page"));
        if (hasRevisions) {expect(html).toContain("对比版本一"); expect(html).toContain("版本对比文档");}
        else expect(html).toContain("暂无已保存的修订版本");
        qc.clear();
    });
});

describe("overview statistics", () => {
    const data = {project: {id: "p", name: "项目", source: "MANUAL", status: "READY_FOR_REVIEW"},
        phase2Document: {chapters: [{number: "4", blocks: [{type: "heading", anchorId: "section", evaluable: true}, {type: "table", rowAnchorIds: ["r1", "r2"]}]}]},
        requirements: [{id: "r1", nodeType: "requirement"}, {id: "r2", nodeType: "requirement"}, {id: "hidden", nodeType: "requirement"}],
        requirementCoverage: 75, requirementCoverageDetails: {total: 5, applicable: 4, covered: 3, uncovered: 1, nonRequirement: 1, items: []}} as unknown as ReviewData;
    it("counts rendered requirements, applicable coverage, and only the latest valid evaluations", () => {
        const reviews = [{nodeId: "section", version: 1, weightedScore: 2}, {nodeId: "section", version: 2, weightedScore: 4.3}, {nodeId: "hidden", version: 1, weightedScore: 5}] as ReviewRecord[];
        expect(overviewStatistics(data, reviews)).toEqual({count: 2, coverage: 75, covered: 3, applicable: 4, uncovered: 1, score: 4.3});
    });
    it("does not fabricate unavailable metrics or final coverage during generation", () => {
        expect(overviewStatistics()).toEqual({count: undefined, coverage: undefined, covered: undefined, applicable: undefined, uncovered: undefined, score: undefined});
        expect(overviewStatistics({...data, project: {...data.project, status: "GENERATING"}})).toMatchObject({count: 2, coverage: undefined, uncovered: undefined, score: undefined});
    });
});

describe("requirement document upload", () => {
    it("accepts a single nonempty DOCX up to the server limit", () => {
        expect(validateRequirementUpload({name: "requirements.DOCX", size: 32 * 1024 * 1024})).toBeUndefined();
        expect(validateRequirementUpload({name: "requirements.doc", size: 123})).toBeTruthy();
        expect(validateRequirementUpload({name: "requirements.docx", size: 0})).toBeTruthy();
        expect(validateRequirementUpload({name: "requirements.docx", size: 32 * 1024 * 1024 + 1})).toBeTruthy();
    });
});
