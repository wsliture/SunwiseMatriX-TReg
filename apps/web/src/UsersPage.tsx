import {useEffect, useState} from "react";
import {Alert, Button, Descriptions, Dropdown, Form, Input, Modal, Select, Space, Table, Tag, message, type MenuProps} from "antd";
import {CheckCircleOutlined, EllipsisOutlined, PlusOutlined, SafetyCertificateOutlined, SearchOutlined, StopOutlined, TeamOutlined} from "@ant-design/icons";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type CurrentUser} from "./api";
import {ManagementLayout} from "./ManagementLayout";

type Role = CurrentUser["role"];
export type ManagedUser = {id:string;username:string;displayName:string;department:string|null;remark:string|null;
    role:Role;active:boolean;createdAt:string;updatedAt:string;lastLoginAt:string|null};
export type UsersResponse = {items:ManagedUser[];total:number;page:number;pageSize:number;
    statistics:{total:number;active:number;disabled:number;administrators:number}};
type UserForm = {username?:string;displayName:string;department?:string;remark?:string;role:Role;active:boolean;password?:string;confirmPassword?:string};
type Dialog = {kind:"create"} | {kind:"edit"|"reset"|"status"|"detail";user:ManagedUser};
const roleLabels: Record<Role,string> = {ADMIN:"管理员",REVIEWER:"评审员",VIEWER:"查看员"};
const roleOptions = (Object.keys(roleLabels) as Role[]).map(value=>({value,label:roleLabels[value]}));
const date = (value?:string|null) => value ? new Date(value).toLocaleString("zh-CN",{hour12:false}).replaceAll("/","-") : "—";
const fmtName = (user:ManagedUser) => user.displayName || user.username;
export function userMenuItems(user:ManagedUser, currentId?:string): MenuProps["items"] {
    const own = user.id === currentId;
    return [{key:"detail",label:"查看详情"},{key:"reset",label:"重置密码",disabled:own},
        {key:"status",label:user.active?"停用账号":"启用账号",danger:user.active,disabled:own}];
}
const roleTag = (role:Role) => <Tag color={role==="ADMIN"?"blue":role==="REVIEWER"?"cyan":"default"}>{roleLabels[role]}</Tag>;
const statusTag = (active:boolean) => <Tag color={active?"green":"default"}>{active?"正常":"停用"}</Tag>;

function UserDialog({dialog,currentId,onClose,onSaved}: {dialog:Dialog;currentId?:string;onClose:()=>void;onSaved:()=>void}) {
    const user = "user" in dialog ? dialog.user : undefined, own = user?.id === currentId;
    const [form] = Form.useForm<UserForm>();
    const mutation = useMutation({
        mutationFn: async (values: Partial<UserForm>) => {
            if (dialog.kind === "reset") return api("/users/"+user!.id+"/reset-password",{method:"POST",body:JSON.stringify({password:values.password})});
            if (dialog.kind === "status") return api("/users/"+user!.id,{method:"PATCH",body:JSON.stringify({active:!user!.active})});
            const {username, password, confirmPassword: _confirm, ...profile} = values;
            const body = dialog.kind === "create" ? {...profile,username,password} : {...profile,...(own?{role:user!.role,active:user!.active}:{})};
            return api(dialog.kind === "create"?"/users":"/users/"+user!.id,{method:dialog.kind==="create"?"POST":"PATCH",body:JSON.stringify(body)});
        },
        onSuccess:()=>{message.success(dialog.kind==="create"?"用户创建成功":dialog.kind==="reset"?"密码已重置":dialog.kind==="status"?"账号状态已更新":"用户信息已保存");onSaved();onClose()}
    });
    const passwordFields = <>
        <Form.Item name="password" label={dialog.kind==="reset"?"新密码":"初始密码"} rules={[{required:true,message:"请输入密码"},{min:8,max:128,message:"密码长度必须为8至128个字符"}]}><Input.Password autoComplete="new-password"/></Form.Item>
        <Form.Item name="confirmPassword" label="确认密码" dependencies={["password"]} rules={[{required:true,message:"请再次输入密码"},({getFieldValue})=>({validator:(_,value)=>!value||value===getFieldValue("password")?Promise.resolve():Promise.reject(new Error("两次输入的密码不一致"))})]}><Input.Password autoComplete="new-password"/></Form.Item>
    </>;
    const title = dialog.kind==="create"?"新增用户":dialog.kind==="edit"?"编辑用户":dialog.kind==="reset"?"重置密码":dialog.kind==="status"?(user!.active?"停用账号":"启用账号"):"用户详情";
    return <Modal open title={title} width={dialog.kind==="create"||dialog.kind==="edit"?650:480} onCancel={onClose}
        closable={!mutation.isPending} maskClosable={!mutation.isPending} keyboard={!mutation.isPending}
        cancelButtonProps={{disabled:mutation.isPending}} cancelText="取消"
        confirmLoading={mutation.isPending} okText={dialog.kind==="create"?"创建用户":"确认"}
        okButtonProps={{danger:dialog.kind==="status"&&user?.active}}
        footer={dialog.kind==="detail"?<Button onClick={onClose}>关闭</Button>:undefined}
        onOk={()=>dialog.kind==="status"?mutation.mutate({}):form.submit()}>
        {mutation.error && <Alert className="user-dialog-error" type="error" showIcon message={mutation.error.message}/>}
        {dialog.kind==="detail" && user && <Descriptions column={1} size="small" bordered items={[
            {key:"username",label:"用户名",children:user.username},{key:"name",label:"姓名",children:fmtName(user)},
            {key:"department",label:"所属部门",children:user.department||"—"},{key:"role",label:"角色",children:roleTag(user.role)},
            {key:"status",label:"账号状态",children:statusTag(user.active)},{key:"created",label:"创建时间",children:date(user.createdAt)},
            {key:"updated",label:"更新时间",children:date(user.updatedAt)},{key:"last",label:"最近登录",children:user.lastLoginAt?date(user.lastLoginAt):"从未登录"},
            {key:"remark",label:"备注",children:user.remark||"—"}]}/>}
        {dialog.kind==="status" && <Alert type={user!.active?"warning":"info"} showIcon message={user!.active?`确认停用 ${user!.username}？`:`确认启用 ${user!.username}？`}
            description={user!.active?"账号将无法登录，已有登录会话将失效。历史评审和修订记录将保留。":"该用户可重新登录系统，原角色权限保持不变。"}/>}
        {dialog.kind==="reset" && <><Alert type="info" showIcon message={`为 ${user!.username} 重置密码，现有登录会话将失效。`}/>
            <Form form={form} layout="vertical" autoComplete="off" onFinish={values=>mutation.mutate(values)} className="user-editor-form">{passwordFields}</Form></>}
        {(dialog.kind==="create"||dialog.kind==="edit") && <Form form={form} layout="vertical" autoComplete="off" className="user-editor-form"
            initialValues={user?{...user,displayName:fmtName(user)}:{role:"REVIEWER",active:true}} onFinish={values=>mutation.mutate(values)}>
            <div className="user-form-grid">
                <Form.Item name="username" label="用户名" rules={[{required:true,whitespace:true,max:64,message:"请输入不超过64个字符的用户名"}]}><Input disabled={!!user} placeholder="请输入用户名"/></Form.Item>
                <Form.Item name="displayName" label="姓名" rules={[{required:true,whitespace:true,max:64,message:"请输入不超过64个字符的姓名"}]}><Input placeholder="请输入姓名"/></Form.Item>
                <Form.Item name="department" label="所属部门"><Input maxLength={128} placeholder="选填"/></Form.Item>
                <Form.Item name="role" label="用户角色" rules={[{required:true}]}><Select disabled={own} options={roleOptions}/></Form.Item>
                {dialog.kind==="create" && passwordFields}
                <Form.Item name="active" label="账号状态" rules={[{required:true}]}><Select disabled={own} options={[{value:true,label:"正常"},{value:false,label:"停用"}]}/></Form.Item>
            </div>
            <Form.Item name="remark" label="备注"><Input.TextArea maxLength={500} rows={3} showCount placeholder="选填"/></Form.Item>
        </Form>}
    </Modal>;
}

export function UsersPage() {
    const qc = useQueryClient(), current = qc.getQueryData<CurrentUser>(["me"]);
    const [search,setSearch] = useState(""), [q,setQ] = useState(""), [role,setRole] = useState<Role|undefined>(), [status,setStatus] = useState<string|undefined>();
    const [page,setPage] = useState(1), [pageSize,setPageSize] = useState(20), [dialog,setDialog] = useState<Dialog>();
    useEffect(()=>{const timer=setTimeout(()=>{setQ(search.trim());setPage(1)},300);return()=>clearTimeout(timer)},[search]);
    const query = useQuery({queryKey:["users",q,role,status,page,pageSize],queryFn:({signal})=>{
        const params = new URLSearchParams({q,page:String(page),pageSize:String(pageSize)});
        if(role) params.set("role",role);if(status) params.set("status",status);
        return api<UsersResponse>("/users?"+params,{signal});
    }});
    const data = query.data, stats = data?.statistics;
    useEffect(()=>{if(data && data.page!==page)setPage(data.page)},[data,page]);
    const openAction = (key:string,user:ManagedUser) => {if(key==="detail"||key==="reset"||key==="status")setDialog({kind:key,user})};
    return <ManagementLayout>
        <div className="management-title"><h1>用户管理</h1><p>管理系统用户及访问权限</p></div>
        <div className="user-statistics">{[
            {label:"用户总数",value:stats?.total,icon:<TeamOutlined/>,color:""},
            {label:"正常用户",value:stats?.active,icon:<CheckCircleOutlined/>,color:"green"},
            {label:"停用用户",value:stats?.disabled,icon:<StopOutlined/>,color:"gray"},
            {label:"管理员",value:stats?.administrators,icon:<SafetyCertificateOutlined/>,color:"purple"}
        ].map(item=><div className="user-stat" key={item.label}><span className={"stat-icon "+item.color}>{item.icon}</span><div><span>{item.label}</span><strong>{item.value??"—"}</strong></div></div>)}</div>
        <section className="user-list-panel">
            <div className="user-list-toolbar"><h2>用户列表</h2><div className="user-list-actions">
                <Input allowClear prefix={<SearchOutlined/>} placeholder="搜索用户名、姓名、部门" maxLength={128} value={search} onChange={event=>setSearch(event.target.value)}/>
                <Select allowClear placeholder="全部角色" value={role} options={roleOptions} onChange={value=>{setRole(value);setPage(1)}}/>
                <Select allowClear placeholder="全部状态" value={status} options={[{value:"active",label:"正常"},{value:"disabled",label:"停用"}]} onChange={value=>{setStatus(value);setPage(1)}}/>
                <Button type="primary" icon={<PlusOutlined/>} onClick={()=>setDialog({kind:"create"})}>新增用户</Button>
            </div></div>
            {query.error && <Alert type="error" showIcon message={query.error.message} action={<Button size="small" onClick={()=>void query.refetch()}>重试</Button>}/>}
            <Table<ManagedUser> rowKey="id" loading={query.isPending} dataSource={data?.items||[]} scroll={{x:1050}} size="middle"
                locale={{emptyText:"暂无用户"}} pagination={{current:page,pageSize,total:data?.total??0,pageSizeOptions:[20,50,100],showSizeChanger:true,showTotal:total=>`共 ${total} 条记录`,
                    onChange:(next,size)=>{setPageSize(size);setPage(size===pageSize?next:1)}}} columns={[
                    {title:"用户名",dataIndex:"username",width:150,render:(value,user)=><Space><strong>{value}</strong>{user.id===current?.id&&<Tag color="blue">当前</Tag>}</Space>},
                    {title:"姓名",dataIndex:"displayName",width:120,render:(_,user)=>fmtName(user)},
                    {title:"所属部门",dataIndex:"department",width:140,ellipsis:true,render:value=>value||"—"},
                    {title:"角色",dataIndex:"role",width:100,render:roleTag},
                    {title:"状态",dataIndex:"active",width:90,render:statusTag},
                    {title:"创建时间",dataIndex:"createdAt",width:155,render:date},
                    {title:"最近登录时间",dataIndex:"lastLoginAt",width:155,render:value=>value?date(value):"从未登录"},
                    {title:"操作",width:105,render:(_,user)=><Space size={2}><Button type="link" size="small" onClick={()=>setDialog({kind:"edit",user})}>编辑</Button>
                        <Dropdown trigger={["click"]} menu={{items:userMenuItems(user,current?.id),onClick:({key})=>openAction(key,user)}}><Button type="text" size="small" aria-label="更多操作" icon={<EllipsisOutlined/>}/></Dropdown></Space>}
                ]}/>
        </section>
        {dialog && <UserDialog key={dialog.kind+("user" in dialog?dialog.user.id:"")} dialog={dialog} currentId={current?.id} onClose={()=>setDialog(undefined)} onSaved={()=>void qc.invalidateQueries({queryKey:["users"]})}/>}
    </ManagementLayout>;
}
