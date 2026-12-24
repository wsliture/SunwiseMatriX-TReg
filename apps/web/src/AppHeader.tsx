import {BrowseButton, BrowseLink} from "./navigation";
import {useContext, useState, type ReactNode} from "react";
import {Avatar, Button, Dropdown, Layout, Tooltip, type MenuProps} from "antd";
import {ArrowLeftOutlined, LogoutOutlined, QuestionCircleOutlined, SettingOutlined, UserOutlined} from "@ant-design/icons";
import {useQueryClient} from "@tanstack/react-query";
import {useLocation, useNavigate} from "react-router-dom";
import {api, type CurrentUser} from "./api";
import {ProjectIdentity} from "./projectIdentity";
import {SettingsModal, type SettingsTab} from "./SettingsModal";

const userManualFilename = "SunwiseMatriX TReg用户使用手册.pdf";

export function HeaderBrand({beforeLeave}: {beforeLeave?: () => boolean}) {
    const {pathname} = useLocation();
    return pathname === "/" ? <b className="header-brand">SunwiseMatriX TReg</b>
        : <BrowseLink to="/" className="header-brand" beforeLeave={beforeLeave}>SunwiseMatriX TReg</BrowseLink>;
}

export function accountMenuItems(user?: CurrentUser | null): NonNullable<MenuProps["items"]> {
    const roleName = user?.role === "ADMIN" ? "管理员" : user?.role === "REVIEWER" ? "评审员" : "查看者";
    return [{key: "account", disabled: true, label: <div className="account-menu-summary">
        <b>{user?.username || "当前用户"}</b><span>{roleName}</span>
    </div>}, {type: "divider"}, {key: "settings", icon: <SettingOutlined/>, label: "系统配置"},
        {type: "divider"}, {key: "logout", icon: <LogoutOutlined/>, label: "退出登录"}];
}

export function AppHeader({backTo, backLabel = "返回项目", actions, beforeLeave, projectName, backTooltip}: {
    projectName?: string;
    backTooltip?: string;
    backTo?: string;
    backLabel?: string;
    actions?: ReactNode;
    beforeLeave?: () => boolean
}) {
    const projectIdentity = useContext(ProjectIdentity);
    const navigate = useNavigate(), queryClient = useQueryClient(), user = queryClient.getQueryData<CurrentUser>(["me"]) ?? projectIdentity,
        [settingsOpen, setSettingsOpen] = useState(false), [settingsTab, setSettingsTab] = useState<SettingsTab>("password");
    const openSettings = () => {
        setSettingsTab("password");
        setSettingsOpen(true)
    };
    const logout = async () => {
        if (beforeLeave && !beforeLeave()) return;
        await api("/auth/logout", {method: "POST"});
        queryClient.setQueryData(["me"], null);
        navigate("/login", {replace: true})
    };
    return <><Layout.Header className="header"><HeaderBrand beforeLeave={beforeLeave}/>{backTo &&
        <Tooltip title={backTooltip} trigger={["hover", "focus"]}><span className="header-back"><BrowseButton icon={<ArrowLeftOutlined/>} to={backTo} beforeLeave={beforeLeave}>{backLabel}</BrowseButton></span></Tooltip>}{projectName && <Tooltip title={projectName} trigger={["hover", "focus"]}><span className="header-project" tabIndex={0}>当前项目：{projectName}</span></Tooltip>}<span className="grow"/>{actions}<Tooltip title="下载使用手册">
        <Button shape="circle" aria-label="下载使用手册" icon={<QuestionCircleOutlined/>}
                href={`/manuals/${encodeURIComponent(userManualFilename)}`}
                download={userManualFilename}/>
    </Tooltip>{user?.service ? <span>{user.username}</span> : <Dropdown placement="bottomRight" trigger={["click"]} menu={{
        items: accountMenuItems(user),
        onClick: ({key}) => {
            if (key === "logout") void logout();
            else if (key === "settings") openSettings()
        }
    }}><Button shape="circle" className="account-menu-trigger" aria-label="用户菜单">
        <Avatar size={30} icon={<UserOutlined/>}/>
    </Button></Dropdown>}</Layout.Header><SettingsModal open={settingsOpen} activeTab={settingsTab} user={user}
        onTabChange={setSettingsTab} onClose={() => setSettingsOpen(false)} beforeLeave={beforeLeave}/></>
}
