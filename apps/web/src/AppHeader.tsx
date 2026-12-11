import {BrowseButton, BrowseLink} from "./navigation";
import {useContext, useState, type ReactNode} from "react";
import {Avatar, Button, Dropdown, Layout, Tooltip} from "antd";
import {ArrowLeftOutlined, CodeOutlined, KeyOutlined, LogoutOutlined, QuestionCircleOutlined, UserAddOutlined, UserOutlined} from "@ant-design/icons";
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

export function settingsTabsForRole(role?: CurrentUser["role"]): SettingsTab[] {
    return role === "ADMIN" ? ["password", "users", "opencode", "matrix"] : ["password"]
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
        [settingsOpen, setSettingsOpen] = useState(false), [settingsTab, setSettingsTab] = useState<SettingsTab>("password"),
        roleName = user?.role === "ADMIN" ? "管理员" : user?.role === "REVIEWER" ? "评审员" : "查看者";
    const openSettings = (tab: SettingsTab) => {
        setSettingsTab(tab);
        setSettingsOpen(true)
    };
    const logout = async () => {
        if (beforeLeave && !beforeLeave()) return;
        await api("/auth/logout", {method: "POST"});
        queryClient.setQueryData(["me"], null);
        navigate("/login", {replace: true})
    };
    const settingPresentation = {
        password: {icon: <KeyOutlined/>, label: "修改密码"},
        users: {icon: <UserAddOutlined/>, label: "添加用户"},
        opencode: {icon: <CodeOutlined/>, label: "OpenCode 配置"},
        matrix: {icon: <CodeOutlined/>, label: "Matrix 对接"}
    };
    const settingsItems = settingsTabsForRole(user?.role).map(tab => ({
        key: `settings:${tab}`, ...settingPresentation[tab]
    }));
    return <><Layout.Header className="header"><HeaderBrand beforeLeave={beforeLeave}/>{backTo &&
        <Tooltip title={backTooltip} trigger={["hover", "focus"]}><span className="header-back"><BrowseButton icon={<ArrowLeftOutlined/>} to={backTo} beforeLeave={beforeLeave}>{backLabel}</BrowseButton></span></Tooltip>}{projectName && <Tooltip title={projectName} trigger={["hover", "focus"]}><span className="header-project" tabIndex={0}>当前项目：{projectName}</span></Tooltip>}<span className="grow"/>{actions}<Tooltip title="下载使用手册">
        <Button shape="circle" aria-label="下载使用手册" icon={<QuestionCircleOutlined/>}
                href={`/manuals/${encodeURIComponent(userManualFilename)}`}
                download={userManualFilename}/>
    </Tooltip>{user?.service ? <span>{user.username}</span> : <Dropdown placement="bottomRight" trigger={["click"]} menu={{
        items: [{key: "account", disabled: true, label: <div className="account-menu-summary">
            <b>{user?.username || "当前用户"}</b><span>{roleName}</span>
        </div>}, {type: "divider"}, ...settingsItems, {type: "divider"},
            {key: "logout", icon: <LogoutOutlined/>, label: "退出登录"}],
        onClick: ({key}) => {
            if (key === "logout") void logout();
            else if (key.startsWith("settings:")) openSettings(key.slice(9) as SettingsTab)
        }
    }}><Button shape="circle" className="account-menu-trigger" aria-label="用户菜单">
        <Avatar size={30} icon={<UserOutlined/>}/>
    </Button></Dropdown>}</Layout.Header><SettingsModal open={settingsOpen} activeTab={settingsTab} user={user}
        onTabChange={setSettingsTab} onClose={() => setSettingsOpen(false)} beforeLeave={beforeLeave}/></>
}
