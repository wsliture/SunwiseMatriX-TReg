import {describe, expect, it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MemoryRouter} from "react-router-dom";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ManagementLayout} from "../src/ManagementLayout";
import {UsersPage,userMenuItems,type ManagedUser,type UsersResponse} from "../src/UsersPage";
import type {CurrentUser} from "../src/api";

const user:ManagedUser={id:"admin",username:"admin",displayName:"管理员姓名",department:"测试部",remark:null,role:"ADMIN",active:true,
    createdAt:"2026-12-29T00:00:00Z",updatedAt:"2026-12-29T00:00:00Z",lastLoginAt:null};
const response:UsersResponse={items:[user],total:1,page:1,pageSize:20,statistics:{total:1,active:1,disabled:0,administrators:1}};
const render=(role:CurrentUser["role"], page=false)=>{
    const qc=new QueryClient();
    qc.setQueryData(["me"],{id:"admin",username:"admin",role});
    qc.setQueryData(["users","",undefined,undefined,1,20],response);
    try{return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/users"]}>
        {page?<UsersPage/>:<ManagementLayout>内容</ManagementLayout>}
    </MemoryRouter></QueryClientProvider>)}finally{qc.clear()}
};
describe("user management page",()=>{
    it("shows the independent navigation only for administrators",()=>{
        expect(render("ADMIN")).toContain('href="/users"');
        expect(render("REVIEWER")).not.toContain('href="/users"');
        expect(render("VIEWER")).not.toContain('href="/users"');
    });
    it("renders the table and status statistics in the shared layout",()=>{
        const html=render("ADMIN",true);
        for(const value of ["用户列表","用户总数","新增用户","所属部门","最近登录时间","管理员姓名","从未登录"])expect(html).toContain(value);
    });
    it("offers account actions but disallows self-reset and self-disable",()=>{
        expect(userMenuItems(user,"admin")).toEqual(expect.arrayContaining([expect.objectContaining({key:"reset",disabled:true}),expect.objectContaining({key:"status",disabled:true})]));
        expect(userMenuItems({...user,active:false},"other")).toEqual(expect.arrayContaining([expect.objectContaining({key:"status",label:"启用账号",disabled:false})]));
    });
});
