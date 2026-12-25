import React from "react";
import ReactDOM from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {BrowserRouter} from "react-router-dom";
import {ConfigProvider, type ThemeConfig} from "antd";
// Ant Design 5 static APIs (Modal.confirm, message, notification) need React 19 rendering support.
import "@ant-design/v5-patch-for-react-19";
import "antd/dist/reset.css";
import "./style.css";
import {App} from "./ui";

const theme: ThemeConfig = {
    token: {
        colorPrimary: "#155dfb",
        colorSuccess: "#00875a",
        colorText: "#0f172a",
        colorTextSecondary: "#475569",
        colorBgLayout: "#f5f7fa",
        colorBorder: "#cbd5e1",
        colorBorderSecondary: "#dce5ef",
        borderRadius: 6,
        fontFamily: 'Inter, "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif'
    },
    components: {Layout: {headerBg: "#fff", headerColor: "#0f172a"}}
};

ConfigProvider.config({holderRender: children => <ConfigProvider theme={theme}>{children}</ConfigProvider>});

ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><QueryClientProvider
    client={new QueryClient()}><BrowserRouter><ConfigProvider theme={theme}><App/></ConfigProvider></BrowserRouter>
</QueryClientProvider></React.StrictMode>);
