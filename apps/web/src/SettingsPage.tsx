import {useCallback, useRef, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {SettingsModal, type SettingsTab} from "./SettingsModal";
import {ManagementLayout} from "./ManagementLayout";
import {type CurrentUser} from "./api";

export function SettingsPage() {
    const user = useQueryClient().getQueryData<CurrentUser>(["me"]);
    const [tab, setTab] = useState<SettingsTab>(user?.role === "ADMIN" ? "opencode" : "password");
    const guard = useRef<() => boolean>(() => true);
    const onNavigationGuard = useCallback((next: () => boolean) => {guard.current = next;}, []);
    return <ManagementLayout beforeLeave={() => guard.current()}><div className="management-title"><h1>系统管理</h1><p>管理系统配置和账号安全</p></div>
        <section className="management-settings"><SettingsModal inline open onNavigationGuard={onNavigationGuard} activeTab={tab} user={user} onTabChange={setTab} onClose={() => {}}/></section>
    </ManagementLayout>;
}
