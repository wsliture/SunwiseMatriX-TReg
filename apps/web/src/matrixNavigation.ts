import {createContext} from "react";

export type Bootstrap = {
    type: "matrix:planning:bootstrap";
    projectId: string;
    runId: string | null;
    token: string;
    openRequirementId?: string;
};

export function validItemId(value: unknown): value is string {
    return typeof value === "string" && !!value.trim() && value.length <= 200;
}

export function readBootstrap(data: unknown): Bootstrap | undefined {
    if (!data || typeof data !== "object") return;
    const {type, projectId, runId, token, openRequirementId} = data as Partial<Bootstrap>;
    if (type !== "matrix:planning:bootstrap" || typeof projectId !== "string" || !projectId.trim() ||
        !(runId === null || typeof runId === "string" && runId.trim()) ||
        typeof token !== "string" || !token.trim()) return;
    return {type, projectId, runId, token,
        openRequirementId: runId && validItemId(openRequirementId) ? openRequirementId : undefined};
}

export type RequirementRequest = {itemId: string; complete: () => void};

export function createNavigation({projectId, runId, openRequirementId}: Bootstrap,
                                 send: (message: object) => void) {
    let acknowledged = false;
    const request: RequirementRequest | undefined = runId && openRequirementId ? {
        itemId: openRequirementId,
        complete() {
            if (acknowledged) return;
            acknowledged = true;
            send({type: "matrix:planning:item-opened", projectId, itemId: openRequirementId});
        }
    } : undefined;
    return {
        request,
        openCase(caseId: string) {
            if (runId && validItemId(caseId)) {
                send({type: "matrix:planning:open-case", projectId, planningRunId: runId, caseId});
            }
        }
    };
}

export const MatrixNavigation = createContext<ReturnType<typeof createNavigation> | undefined>(undefined);
