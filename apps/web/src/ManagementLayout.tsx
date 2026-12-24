import type {ReactNode} from "react";
import {AppHeader} from "./AppHeader";
import {FolderOutlined, SettingOutlined} from "@ant-design/icons";
import {BrowseLink} from "./navigation";
import {useLocation} from "react-router-dom";
import "./Management.css";

export function ManagementLayout({children, beforeLeave}: {children: ReactNode; beforeLeave?: () => boolean}) {
    const settings = useLocation().pathname === "/settings";
    return <div className="management-shell">
        <AppHeader management beforeLeave={beforeLeave}/>
        <div className="management-body">
            <aside className="management-sidebar" aria-label="管理导航">
                <BrowseLink to="/" beforeLeave={beforeLeave} className={`management-nav ${!settings ? "selected" : ""}`}><FolderOutlined/>项目管理</BrowseLink>
                <BrowseLink to="/settings" beforeLeave={beforeLeave} className={`management-nav ${settings ? "selected" : ""}`}><SettingOutlined/>系统管理</BrowseLink>
            </aside>
            <main className="management-main">{children}</main>
        </div>
    </div>;
}
