import {BrowseButton, BrowseLink} from "./navigation";
import {useContext, type ReactNode} from "react";
import {Button, Dropdown, Layout, Tooltip, message, type MenuProps} from "antd";
import {ArrowLeftOutlined, DownOutlined, DownloadOutlined, LogoutOutlined, QuestionCircleOutlined, UserOutlined} from "@ant-design/icons";
import {useQueryClient} from "@tanstack/react-query";
import {useLocation, useNavigate} from "react-router-dom";
import {api, type CurrentUser} from "./api";
import {ProjectIdentity} from "./projectIdentity";
import tregLogo from "./assets/TReg-logo.png";

const userManualFilename = "SunwiseMatriX TReg用户使用手册.pdf";
export function HeaderBrand({beforeLeave}: {beforeLeave?: () => boolean}) {
    const {pathname} = useLocation();
    return pathname === "/" ? <b className="header-brand">SunwiseMatriX TReg</b>
        : <BrowseLink to="/" className="header-brand" beforeLeave={beforeLeave}>SunwiseMatriX TReg</BrowseLink>;
}
export function accountMenuItems(user?: CurrentUser | null): NonNullable<MenuProps["items"]> {
    const roleName = user?.role === "ADMIN" ? "管理员" : user?.role === "REVIEWER" ? "评审员" : "查看者";
    return [{key: "account", disabled: true, label: <div className="account-menu-summary"><b>{user?.username || "当前用户"}</b><span>{roleName}</span></div>},
        {type: "divider"}, {key: "logout", icon: <LogoutOutlined/>, label: "退出登录"}];
}
export function AppHeader({backTo, backLabel = "返回项目", actions, beforeLeave, projectName, backTooltip, management = false}: {
    projectName?: string; backTooltip?: string; backTo?: string; backLabel?: string; actions?: ReactNode;
    beforeLeave?: () => boolean; management?: boolean
}) {
    const identity = useContext(ProjectIdentity), navigate = useNavigate(), qc = useQueryClient(), user = qc.getQueryData<CurrentUser>(["me"]) ?? identity;
    const logout = async () => {
        if (beforeLeave && !beforeLeave()) return;
        try {
            await api("/auth/logout", {method: "POST"}); await qc.cancelQueries();
            qc.removeQueries({predicate: query => query.queryKey[0] !== "me"});
            qc.setQueryData(["me"], null); navigate("/login", {replace: true});
        } catch (error) { message.error(error instanceof Error ? error.message : "退出登录失败"); }
    };
    const role = user?.role === "ADMIN" ? "管理员" : user?.role === "REVIEWER" ? "评审员" : "查看者";
    return <Layout.Header className={`header ${management ? "management-banner" : ""}`}>
        {management ? <BrowseLink to="/" className="management-brand" beforeLeave={beforeLeave}><img src={tregLogo} alt="TReg"/><span>测试需求智能生成工具&nbsp; 天测 SunwiseMatriX TReg</span></BrowseLink> : <HeaderBrand beforeLeave={beforeLeave}/>}
        {backTo && <Tooltip title={backTooltip}><span className="header-back"><BrowseButton icon={<ArrowLeftOutlined/>} to={backTo} beforeLeave={beforeLeave}>{backLabel}</BrowseButton></span></Tooltip>}
        {projectName && <Tooltip title={projectName}><span className="header-project" tabIndex={0}>当前项目：{projectName}</span></Tooltip>}
        <span className="grow"/>{actions}
        <Dropdown placement="bottomRight" trigger={["click"]} menu={{items: [{key: "manual", icon: <DownloadOutlined/>,
            label: <a href={`/manuals/${encodeURIComponent(userManualFilename)}`} download={userManualFilename}>下载用户手册</a>}]}}>
            <Button type="text" className="management-header-action" icon={<QuestionCircleOutlined/>}>帮助中心 <DownOutlined/></Button>
        </Dropdown>
        {user?.service ? <span>{user.username}</span> : <Dropdown placement="bottomRight" trigger={["click"]} menu={{items: accountMenuItems(user), onClick: ({key}) => {if (key === "logout") void logout()}}}>
            <Button className="management-header-action" type="text" icon={<UserOutlined/>}>{role} <DownOutlined/></Button>
        </Dropdown>}
    </Layout.Header>;
}
