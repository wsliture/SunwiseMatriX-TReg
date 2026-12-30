import type {ReactNode} from "react";
import {AppHeader} from "./AppHeader";
import {FolderOutlined, SettingOutlined, TeamOutlined} from "@ant-design/icons";
import {BrowseLink} from "./navigation";
import {useQueryClient} from "@tanstack/react-query";
import type {CurrentUser} from "./api";
import {useLocation} from "react-router-dom";
import "./Management.css";

export function ManagementLayout({children, beforeLeave}: {children: ReactNode; beforeLeave?: () => boolean}) {
    const pathname = useLocation().pathname;
    const user = useQueryClient().getQueryData<CurrentUser>(["me"]);
    const settings = pathname === "/settings", users = pathname === "/users";
    return <div className="management-shell">
        <AppHeader beforeLeave={beforeLeave}/>
        <div className="management-body">
            <aside className="management-sidebar" aria-label="管理导航">
                <BrowseLink to="/" beforeLeave={beforeLeave} className={`management-nav ${!settings && !users ? "selected" : ""}`}><FolderOutlined/>项目管理</BrowseLink>
                {user?.role === "ADMIN" && !user.service && <BrowseLink to="/users" beforeLeave={beforeLeave} className={`management-nav ${users ? "selected" : ""}`}><TeamOutlined/>用户管理</BrowseLink>}
                <BrowseLink to="/settings" beforeLeave={beforeLeave} className={`management-nav ${settings ? "selected" : ""}`}><SettingOutlined/>系统管理</BrowseLink>
            </aside>
            <main className={`management-main${settings ? " management-main-settings" : ""}`}>{children}</main>
        </div>
    </div>;
}
