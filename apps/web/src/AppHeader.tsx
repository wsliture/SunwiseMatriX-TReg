import {BrowseButton, BrowseLink} from "./navigation";
import {useContext, type ReactNode} from "react";
import {Button, Dropdown, Layout, Tooltip, message, type MenuProps} from "antd";
import {ArrowLeftOutlined, DownOutlined, DownloadOutlined, LogoutOutlined, QuestionCircleOutlined, UserOutlined} from "@ant-design/icons";
import {useQueryClient} from "@tanstack/react-query";
import {useLocation, useNavigate} from "react-router-dom";
import {api, type CurrentUser} from "./api";
import {ProjectIdentity} from "./projectIdentity";
import tregLogo from "./assets/TReg-logo.png";
import "./AppHeader.css";

const userManualFilename = "SunwiseMatriX TReg用户使用手册.pdf";
const productTitle = "测试需求智能生成工具 天测 SunwiseMatriX TReg";

export function HeaderBrand({beforeLeave}: {beforeLeave?: () => boolean}) {
    const {pathname} = useLocation();
    const brand = <><img src={tregLogo} alt="TReg"/><span>{productTitle}</span></>;
    return pathname === "/" ? <b className="header-brand app-header-brand" title={productTitle}>{brand}</b>
        : <BrowseLink to="/" className="header-brand app-header-brand" title={productTitle} beforeLeave={beforeLeave}>{brand}</BrowseLink>;
}
export function accountMenuItems(user?: CurrentUser | null): NonNullable<MenuProps["items"]> {
    const roleName = user?.role === "ADMIN" ? "管理员" : user?.role === "REVIEWER" ? "评审员" : "查看者";
    return [{key: "account", disabled: true, label: <div className="account-menu-summary"><b>{user?.username || "当前用户"}</b><span>{roleName}</span></div>},
        {type: "divider"}, {key: "logout", icon: <LogoutOutlined/>, label: "退出登录"}];
}
export function AppHeader({backTo, backLabel = "返回项目", actions, beforeLeave, projectName, backTooltip}: {
    projectName?: string; backTooltip?: string; backTo?: string; backLabel?: string; actions?: ReactNode;
    beforeLeave?: () => boolean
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
    const hasContext = Boolean(backTo || projectName || actions);
    return <Layout.Header className={`header app-header${hasContext ? " app-header-has-context" : ""}`}>
        <HeaderBrand beforeLeave={beforeLeave}/>
        {hasContext && <div className="app-header-context">
            {backTo && <Tooltip title={backTooltip || backLabel}><span className="header-back"><BrowseButton icon={<ArrowLeftOutlined/>} to={backTo} beforeLeave={beforeLeave}>{backLabel}</BrowseButton></span></Tooltip>}
            {projectName && <Tooltip title={projectName}><span className="header-project" tabIndex={0}>当前项目：{projectName}</span></Tooltip>}
            {actions && <div className="app-header-page-actions">{actions}</div>}
        </div>}
        <div className="app-header-utilities">
            <Dropdown placement="bottomRight" trigger={["click"]} menu={{items: [{key: "manual", icon: <DownloadOutlined/>,
                label: <a href={`/manuals/${encodeURIComponent(userManualFilename)}`} download={userManualFilename}>下载用户手册</a>}]}}>
                <Button type="text" className="app-header-action" icon={<QuestionCircleOutlined/>}>帮助中心 <DownOutlined/></Button>
            </Dropdown>
            {user?.service ? <span className="app-header-service" title={user.username}>{user.username}</span> : <Dropdown placement="bottomRight" trigger={["click"]} menu={{items: accountMenuItems(user), onClick: ({key}) => {if (key === "logout") void logout()}}}>
                <Button className="app-header-action" type="text" icon={<UserOutlined/>}>{role} <DownOutlined/></Button>
            </Dropdown>}
        </div>
    </Layout.Header>;
}
