import {useEffect, useRef, useState} from "react";
import {Alert, Button, Form, Input, message, Modal, Space, Spin, Tabs, Typography} from "antd";
import {ApiOutlined, LockOutlined, RobotOutlined, UserAddOutlined} from "@ant-design/icons";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "react-router-dom";
import {api, type CurrentUser} from "./api";

export type SettingsTab = "password" | "users" | "opencode" | "matrix";
export function settingsTabsForRole(role?: CurrentUser["role"]): SettingsTab[] {
    return role === "ADMIN" ? ["password", "users", "opencode", "matrix"] : ["password"];
}

type MatrixSettingsValues = {callbackBase: string; dynamicTestBase: string};
type ModelSettings = {url: string; model_name: string; has_api_key: boolean; legacy: boolean};
type ModelDraft = {url: string; model_name: string; api_key: string | null};
const emptyModel: ModelDraft = {url: "", model_name: "", api_key: ""};
const modelDraft = (settings?: ModelSettings): ModelDraft => ({url: settings?.url ?? "", model_name: settings?.model_name ?? "", api_key: ""});

function MatrixSettings({inline}: {inline: boolean}) {
    const [form] = Form.useForm<MatrixSettingsValues>();
    const query = useQuery({queryKey: ["matrix-settings"],
        queryFn: () => api<MatrixSettingsValues>("/settings/matrix")});
    const client = useQueryClient();
    useEffect(() => {
        if (query.data) form.setFieldsValue(query.data);
    }, [query.data, form]);
    const save = useMutation({
        mutationFn: (value: MatrixSettingsValues) => api<MatrixSettingsValues>("/settings/matrix", {
            method: "PUT", body: JSON.stringify({callbackBase: value.callbackBase ?? "", dynamicTestBase: value.dynamicTestBase ?? ""})
        }),
        onSuccess: value => {
            client.setQueryData(["matrix-settings"], value);
            void client.invalidateQueries({queryKey: ["dynamic-test-traceability"]});
            form.setFieldsValue(value);
        }
    });
    const callbackHint = "用于投递进度和结果。留空会暂停回调。", dynamicHint = "用于获取动态测试用例。留空关闭动态用例追溯。";
    return <Form form={form} layout="vertical" className="settings-form" colon={!inline} labelWrap onValuesChange={() => save.reset()} onFinish={value => save.mutate(value)}>
        <Form.Item name="callbackBase" label="Matrix 回调基地址" extra={callbackHint}>
            <Input placeholder="http://192.168.4.20:8080/jeecg-boot" disabled={!query.isSuccess || save.isPending}/>
        </Form.Item>
        <Form.Item name="dynamicTestBase" label="动态测试服务基地址" extra={dynamicHint}>
            <Input placeholder="http://matrix.intra:8080" disabled={!query.isSuccess || save.isPending}/>
        </Form.Item>
        {query.error && <Alert type="error" showIcon message={query.error.message}/>}
        {save.error && <Alert type="error" showIcon message={save.error.message}/>}
        {save.isSuccess && <Alert className="opencode-config-feedback" type="success" showIcon closable
            message="SunwiseMatriX平台配置已保存" onClose={() => save.reset()}/>}
        <div className="settings-actions"><Button type="primary" htmlType="submit" loading={save.isPending} disabled={!query.isSuccess}>保存配置</Button></div>
    </Form>;
}

export function SettingsModal({open, activeTab, user, onTabChange, onClose, beforeLeave, inline = false, onNavigationGuard}: {
    open: boolean;
    activeTab: SettingsTab;
    user?: CurrentUser;
    onTabChange: (tab: SettingsTab) => void;
    onClose: () => void;
    beforeLeave?: () => boolean;
    inline?: boolean; onNavigationGuard?: (guard: () => boolean) => void
}) {
    const queryClient = useQueryClient(), navigate = useNavigate(), [passwordForm] = Form.useForm(),
        [userForm] = Form.useForm(), [configDraft, setConfigDraft] = useState<ModelDraft>(emptyModel),
        [savedConfig, setSavedConfig] = useState<ModelSettings | null>(null);
    const tabsShell = useRef<HTMLDivElement>(null);
    const [compactTabs, setCompactTabs] = useState(false);
    useEffect(() => {
        const shell = tabsShell.current;
        if (!inline || !shell) return;
        const update = () => {
            if (shell.clientWidth > 0) setCompactTabs(shell.clientWidth < 740);
        };
        update();
        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(update);
            observer.observe(shell);
            return () => observer.disconnect();
        }
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, [inline]);
    const configQuery = useQuery({
        queryKey: ["opencode-config"],
        queryFn: () => api<ModelSettings>("/settings/opencode"),
        refetchOnWindowFocus: false,
        enabled: open && activeTab === "opencode" && user?.role === "ADMIN"
    });
    const changePassword = useMutation({
        mutationFn: (values: {currentPassword: string; newPassword: string}) => api("/auth/change-password", {
            method: "POST", body: JSON.stringify(values)
        }),
        onSuccess: () => {
            message.success("密码修改成功，请重新登录");
            queryClient.setQueryData(["me"], null);
            navigate("/login", {replace: true})
        }
    });
    const createUser = useMutation({
        mutationFn: (values: {username: string; password: string}) => api<{
            id: string;
            username: string;
            role: string;
            createdAt: string
        }>("/settings/users", {method: "POST", body: JSON.stringify(values)}),
        onSuccess: result => {
            userForm.resetFields();
            message.success(`用户“${result.username}”已创建`)
        }
    });
    const saveConfig = useMutation({
        gcTime: 0,
        mutationFn: () => api<ModelSettings>("/settings/opencode", {
            method: "PUT", body: JSON.stringify(configDraft)
        }),
        onSuccess: result => {
            setConfigDraft(modelDraft(result));
            setSavedConfig(result);
            queryClient.setQueryData(["opencode-config"], result)
        }
    });
    const testConfig = useMutation({
        gcTime: 0,
        mutationFn: () => api<{ok: boolean; tool_call: boolean}>("/settings/opencode/test", {
            method: "POST", body: JSON.stringify(configDraft)
        })
    });
    useEffect(() => {
        if (open && activeTab === "opencode" && configQuery.data) {
            setConfigDraft(modelDraft(configQuery.data));
            setSavedConfig(configQuery.data);
        }
    }, [open, activeTab, configQuery.data]);
    const configDirty = savedConfig !== null && (configDraft.url !== savedConfig.url ||
        configDraft.model_name !== savedConfig.model_name || configDraft.api_key !== "");
    const configBusy = saveConfig.isPending || testConfig.isPending;
    useEffect(() => {
        if (!inline || !onNavigationGuard) return;
        onNavigationGuard(() => !configBusy && (!configDirty || window.confirm("放弃未保存的配置修改？")));
        return () => onNavigationGuard(() => true);
    }, [inline, onNavigationGuard, configDirty, configBusy]);
    const configReady = !!savedConfig && !configQuery.isFetching && !configQuery.isError;
    const validModel = configReady && /^https?:\/\/\S+$/i.test(configDraft.url.trim()) && !!configDraft.model_name.trim();
    const keepKey = !!savedConfig?.has_api_key && configDraft.url.trim().replace(/\/+$/, "") === savedConfig.url;
    const resetConfigFeedback = () => {
        saveConfig.reset();
        testConfig.reset();
    };
    const changeConfig = (changes: Partial<ModelDraft>) => {
        setConfigDraft(current => ({...current, ...changes}));
        resetConfigFeedback();
    };
    const confirmDiscardConfig = (next: () => void) => {
        if (configBusy) return;
        const discard = () => {
            setConfigDraft(modelDraft(savedConfig ?? undefined));
            resetConfigFeedback();
            next();
        };
        if (!configDirty) {
            discard();
            return
        }
        Modal.confirm({
            title: "放弃未保存的配置修改？",
            content: "关闭或切换页面后，本次修改将无法恢复。",
            okText: "放弃修改",
            cancelText: "继续编辑",
            okButtonProps: {danger: true},
            onOk: discard
        })
    };
    const allowedTabs = settingsTabsForRole(user?.role);
    const items = [{
        key: "password", label: "修改密码", icon: inline ? <LockOutlined/> : undefined, children: <Form form={passwordForm} layout="vertical" className="settings-form" colon={!inline} labelWrap
            onFinish={values => {
                if (!beforeLeave || beforeLeave()) changePassword.mutate({currentPassword: values.currentPassword, newPassword: values.newPassword})
            }}>
            <Form.Item name="currentPassword" label="当前密码" rules={[{required: true, message: "请输入当前密码"}]}><Input.Password/></Form.Item>
            <Form.Item name="newPassword" label="新密码" extra={inline ? "密码长度必须为8至128个字符。" : undefined} rules={[{required: true, message: "请输入新密码"},
                {min: 8, max: 128, message: "密码长度必须为8至128个字符"}]}><Input.Password/></Form.Item>
            <Form.Item name="confirmPassword" label="确认新密码" dependencies={["newPassword"]} rules={[{required: true, message: "请再次输入新密码"},
                ({getFieldValue}: any) => ({validator(_: unknown, value: string) {
                    return !value || getFieldValue("newPassword") === value ? Promise.resolve() : Promise.reject(new Error("两次输入的新密码不一致"))
                }})]}><Input.Password autoComplete="new-password"/></Form.Item>
            {changePassword.error && <Alert type="error" showIcon message={changePassword.error.message}/>}<div className="settings-actions"><Button
                type="primary" htmlType="submit" loading={changePassword.isPending}>修改密码</Button></div>
        </Form>
    }, ...(allowedTabs.includes("users") ? [{
        key: "users", label: "添加用户", icon: inline ? <UserAddOutlined/> : undefined, children: <Form form={userForm} layout="vertical" className="settings-form" colon={!inline} labelWrap
            onFinish={values => createUser.mutate({username: values.username.trim(), password: values.password})}>
            <Form.Item name="username" label="用户名" rules={[{required: true, whitespace: true, message: "请输入用户名"},
                {max: 64, message: "用户名不能超过64个字符"}]}><Input autoComplete="off" placeholder="请输入用户名"/></Form.Item>
            <Form.Item name="password" label="初始密码" extra={inline ? "密码长度必须为8至128个字符。" : undefined} rules={[{required: true, message: "请输入初始密码"},
                {min: 8, max: 128, message: "密码长度必须为8至128个字符"}]}><Input.Password autoComplete="new-password"/></Form.Item>
            <Form.Item name="confirmPassword" label="确认初始密码" dependencies={["password"]} rules={[{required: true, message: "请再次输入初始密码"},
                ({getFieldValue}: any) => ({validator(_: unknown, value: string) {
                    return !value || getFieldValue("password") === value ? Promise.resolve() : Promise.reject(new Error("两次输入的密码不一致"))
                }})]}><Input.Password/></Form.Item>
            {createUser.isSuccess && <Alert type="success" showIcon closable message={`用户“${createUser.data.username}”创建成功`}
                description="该用户现在可以使用初始密码登录系统。" onClose={() => createUser.reset()}/>}
            {createUser.error && <Alert type="error" showIcon message={createUser.error.message}/>}<div className="settings-actions"><Button
                type="primary" htmlType="submit" loading={createUser.isPending}>创建用户</Button></div>
        </Form>
    }, {
        key: "opencode", label: "模型配置", icon: inline ? <RobotOutlined/> : undefined, children: <div><Alert type="info" showIcon
            message="配置用于测试需求智能生成的 OpenAI 兼容模型服务。"/>
            {configQuery.isLoading ? <Spin/> : <><Form layout="vertical" className="model-settings-form settings-form" colon={!inline} labelWrap autoComplete="off">
                <Form.Item label="模型服务地址（URL）" htmlFor="model-settings-url" required>
                    <Input id="model-settings-url" value={configDraft.url} onChange={event => changeConfig({url: event.target.value})}
                        disabled={!configReady || configBusy} placeholder="https://api.deepseek.com/v1" maxLength={2048}/>
                </Form.Item>
                <Form.Item label="模型名称（Model Name）" htmlFor="model-settings-name" required>
                    <Input id="model-settings-name" value={configDraft.model_name} onChange={event => changeConfig({model_name: event.target.value})}
                        disabled={!configReady || configBusy} placeholder="deepseek-chat" maxLength={256}/>
                </Form.Item>
                <Form.Item label="API Key" htmlFor="model-settings-key">
                    <Input.Password id="model-settings-key" value={configDraft.api_key ?? ""} onChange={event => changeConfig({api_key: event.target.value})}
                        disabled={!configReady || configBusy} autoComplete="new-password" maxLength={4096}
                        placeholder={configDraft.api_key === null ? "保存后将清除当前密钥" : keepKey ? "已配置，留空保持不变" : "请输入 API Key（可选）"}/>
                    {keepKey && <Button type="link" size="small" disabled={configBusy} onClick={() => changeConfig({api_key: configDraft.api_key === null ? "" : null})}>
                        {configDraft.api_key === null ? "撤销清除" : "清除已保存密钥"}
                    </Button>}
                </Form.Item>
            </Form>
                {configQuery.error && <Alert type="error" showIcon message={configQuery.error.message}/>}
                {testConfig.isSuccess && !saveConfig.isPending && <Alert className="opencode-config-feedback" type="success" showIcon
                    message="模型连接及工具调用测试通过"/>}
                {testConfig.error && <Alert className="opencode-config-feedback" type="error" showIcon message="模型连接测试失败" description={testConfig.error.message}/>}
                {saveConfig.isPending && <Alert className="opencode-config-feedback" type="info" showIcon
                    message="正在保存并应用配置"
                    description="正在测试模型、重新加载 OpenCode 并验证配置。失败时将尝试恢复原配置，请勿关闭页面。"/>}
                {saveConfig.isSuccess && <Alert className="opencode-config-feedback" type="success" showIcon closable
                    message="配置已保存并应用" description="OpenCode 服务已完成重新加载，后续启动的任务将使用新配置。"
                    onClose={() => saveConfig.reset()}/>}
                {saveConfig.error && <Alert className="opencode-config-feedback" type="error" showIcon
                    message="配置未能成功应用" description={saveConfig.error.message}/>}<div className="opencode-config-actions settings-actions">
                    <Space><Button disabled={!validModel || configBusy} loading={testConfig.isPending} onClick={() => {saveConfig.reset(); testConfig.mutate()}}>测试连接</Button>
                    <Button type="primary" loading={saveConfig.isPending}
                        disabled={!validModel || !configDirty || configBusy}
                        onClick={() => {testConfig.reset(); saveConfig.mutate()}}>{saveConfig.isPending ? "正在应用" : "保存并应用"}</Button></Space>
                    {!configBusy && !saveConfig.isSuccess && configReady && <Typography.Text type={configDirty ? "warning" : "secondary"}>
                        {configDirty ? "有未保存的修改" : "当前配置已同步"}
                    </Typography.Text>}
                </div></>}
        </div>
    }, {key: "matrix", label: "SunwiseMatriX平台配置", icon: inline ? <ApiOutlined/> : undefined, children: open && activeTab === "matrix" ? <MatrixSettings inline={inline}/> : null}] : [])];
    if (inline) return <div ref={tabsShell} className="settings-tabs-shell">
        <Tabs tabPosition={compactTabs ? "top" : "left"} activeKey={activeTab}
            onChange={key => confirmDiscardConfig(() => onTabChange(key as SettingsTab))}
            items={items.map(item => ({...item, children: <>
                <h2 className="settings-panel-title">{item.key === "matrix" ? "SunwiseMatriX 平台配置" : item.label}</h2>
                {item.children}
            </>}))}/>
    </div>;
    return <Modal open={open} title="系统配置" width={760} footer={null} destroyOnHidden
        closable={!configBusy} keyboard={!configBusy} maskClosable={!configBusy}
        onCancel={() => confirmDiscardConfig(onClose)}>
        <Tabs activeKey={activeTab} onChange={key => confirmDiscardConfig(() => onTabChange(key as SettingsTab))} items={items}/>
    </Modal>
}
