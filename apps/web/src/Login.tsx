import {Button, Form, Input, Alert} from "antd";
import {ArrowRightOutlined, CheckOutlined, FileTextOutlined, LockOutlined, UserOutlined} from "@ant-design/icons";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useLocation, useNavigate} from "react-router-dom";
import {useLayoutEffect} from "react";
import {api, resetSessionExpiredNotification, type CurrentUser} from "./api";
import {safeReturnTo} from "./sessionNavigation";
import sunwiseLogo from "./assets/sunwise-logo.svg";
import tregLogo from "./assets/TReg-logo.png";
import "./Login.css";

type LoginCredentials = {username: string; password: string};

function WorkflowChecklist() {
    return <div className="login-flow-checklist">
        <CheckOutlined/><span/><CheckOutlined/><span/>
    </div>;
}

function LoginWorkflow() {
    return <div className="login-flow" role="img" aria-label="需求规格或任务书，经 AI 智能处理，生成测试需求">
        <div className="login-flow-document">
            <FileTextOutlined className="login-flow-file"/>
            <span>需求规格<br/>/任务书</span>
        </div>
        <ArrowRightOutlined className="login-flow-arrow"/>
        <div className="login-flow-ai">
            <div className="login-flow-chip"><span>AI</span></div>
            <div className="login-flow-branches"/>
            <div className="login-flow-results"><WorkflowChecklist/><WorkflowChecklist/></div>
        </div>
        <ArrowRightOutlined className="login-flow-arrow"/>
        <div className="login-flow-document">
            <FileTextOutlined className="login-flow-file"/>
            <span>测试需求</span>
            <div className="login-flow-output"><CheckOutlined/><span/></div>
        </div>
    </div>;
}

export function Login() {
    const nav = useNavigate(), location = useLocation(), qc = useQueryClient();
    useLayoutEffect(() => {
        const root = document.documentElement;
        root.classList.add("login-active");
        return () => root.classList.remove("login-active");
    }, []);
    const login = useMutation({
        mutationFn: (values: LoginCredentials) => api<CurrentUser>("/auth/login", {method: "POST", body: JSON.stringify(values)}),
        onSuccess: user => {
            resetSessionExpiredNotification();
            qc.setQueryData(["me"], user);
            nav(safeReturnTo((location.state as {returnTo?: unknown} | null)?.returnTo), {replace: true});
        }
    });

    return <div className="login-viewport"><div className="login-page">
        <header className="login-brand"><img src={sunwiseLogo} alt="轩宇信息 SUNWISE INFO"/></header>
        <main className="login-layout">
            <section className="login-intro" aria-label="产品介绍">
                <div className="login-product">
                    <img className="login-product-logo" src={tregLogo} alt="TReg AI"/>
                    <div className="login-product-divider"/>
                    <div className="login-product-heading">
                        <h1>天测 SunwiseMatriX TReg</h1>
                        <p>测试需求智能生成工具</p>
                    </div>
                </div>
                <div className="login-intro-details">
                    <p className="login-tagline">让测试需求编制更高效、覆盖更全面</p>
                    <ul className="login-features">
                        <li>需求智能解析</li><li>测试需求生成</li><li>模板报告输出</li>
                    </ul>
                    <LoginWorkflow/>
                </div>
            </section>
            <section className="login-panel" aria-labelledby="login-heading">
                <div className="login-panel-heading">
                    <p className="login-welcome">欢迎使用天测</p>
                    <h2 id="login-heading">账号登录</h2>
                    <p className="login-subtitle">登录测试需求智能生成工具</p>
                </div>
                <Form<LoginCredentials> className="login-form" name="login" layout="vertical" requiredMark={false}
                    onFinish={values => {if (!login.isPending) login.mutate(values);}}>
                    <Form.Item name="username" label="账号" rules={[{required: true, message: "请输入账号"}]}>
                        <Input prefix={<UserOutlined/>} placeholder="请输入账号" autoComplete="username"/>
                    </Form.Item>
                    <Form.Item name="password" label="密码" rules={[{required: true, message: "请输入密码"}]}>
                        <Input.Password prefix={<LockOutlined/>} placeholder="请输入密码" autoComplete="current-password"/>
                    </Form.Item>
                    {login.error && <Alert className="login-error" type="error" showIcon message={login.error.message}/>}
                    <Button className="login-submit" block type="primary" htmlType="submit" loading={login.isPending}>登录</Button>
                </Form>
                <p className="login-contact">如需开通账号，请联系管理员</p>
            </section>
        </main>
        <footer className="login-copyright">© 2026-2027 北京轩宇信息技术有限公司 版权所有</footer>
    </div></div>;
}
