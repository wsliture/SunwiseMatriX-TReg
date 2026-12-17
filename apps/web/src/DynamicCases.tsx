import {MatrixNavigation, validItemId} from "./matrixNavigation";
import {createContext, useContext} from "react";
import {CheckCircleOutlined, CloseCircleOutlined, ClockCircleOutlined, WarningOutlined, ExperimentOutlined} from "@ant-design/icons";

const styles = {
    已通过: ["pass", CheckCircleOutlined],
    未通过: ["fail", CloseCircleOutlined],
    待执行: ["pending", ClockCircleOutlined],
    未判定: ["pending", ClockCircleOutlined],
    阻塞: ["blocked", WarningOutlined]
} as const;
export type DynamicCase = {caseId: string; caseName: string; status: keyof typeof styles};
export type CaseMapping = Record<string, DynamicCase[]>[];
export type CaseResponse = {availability: "available" | "unconfigured" | "unmapped"; rows: CaseMapping};
export const CaseContext = createContext(new Map<string, DynamicCase[]>());

export function indexCases(rows: CaseMapping, requirements: {id: string; businessId: string}[]) {
    const all = new Set<string>();
    const byBusiness = new Map<string, Map<string, DynamicCase>>();
    for (const row of rows) {
        const [key, cases] = Object.entries(row)[0];
        const unique = byBusiness.get(key) ?? new Map<string, DynamicCase>();
        for (const item of cases) {
            all.add(item.caseId);
            if (!unique.has(item.caseId)) unique.set(item.caseId, item);
        }
        byBusiness.set(key, unique);
    }
    const byNode = new Map<string, DynamicCase[]>();
    for (const {id, businessId} of requirements) {
        const items = byBusiness.get(businessId);
        if (items?.size) byNode.set(id, [...items.values()]);
    }
    const ids = new Set(requirements.map(item => item.businessId));
    const unmatched = [...byBusiness.keys()].filter(id => !ids.has(id));
    return {count: all.size, byNode, unmatched};
}

export const caseTitle = (item: DynamicCase) => [item.caseId, item.caseName, item.status].join(" · ");

export function CaseBadge({item, statusOnly = false}: {item: DynamicCase; statusOnly?: boolean}) {
    const [color, Icon] = styles[item.status];
    const navigation = useContext(MatrixNavigation);
    const props = {className: "tc-chip tc-" + color, title: caseTitle(item)};
    const content = <><Icon/>{statusOnly ? item.status : item.caseId}</>;
    return navigation && !statusOnly && validItemId(item.caseId)
        ? <button type="button" {...props} onClick={event => {
            event.stopPropagation();
            navigation.openCase(item.caseId);
        }}>{content}</button>
        : <span {...props}>{content}</span>;
}

export function CaseLinks({items}: {items: DynamicCase[]}) {
    return <><span className="tc-label"><ExperimentOutlined/>动态用例:</span>
        {!items.length && <span className="tc-chip tc-missing" title="当前测试需求尚未关联任何已发布的动态测试用例">
            <WarningOutlined/>未覆盖</span>}
        {items.map(item => <CaseBadge key={item.caseId} item={item}/>)}</>;
}
