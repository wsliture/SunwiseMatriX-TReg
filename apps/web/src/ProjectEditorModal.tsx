import {useEffect, useRef, useState} from "react";
import {Alert, Button, Form, Input, Modal, Upload, message, List, Space, Spin} from "antd";
import {DeleteOutlined, FileWordOutlined, InboxOutlined} from "@ant-design/icons";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type Project} from "./api";

export const projectHeadingHint = '所有的DOCX文档标题的样式都必须改为 "标题1", "标题2", "标题N"';
type SourceDocuments = {name: string; sourceVersion: number; documents: {name: string; relative: string}[]};
type FileEntry = {key: string; name: string; existing?: string; token?: string; id?: string; relative?: string};
type Staged = {token: string; documents: {id: string; name: string; relative: string}[]};
export function ProjectEditorModal({project, onClose, onSaved}: {project?: {id: string; name: string; hasHistory?: boolean}; onClose: () => void; onSaved: (project: Project) => void}) {
    const [form] = Form.useForm<{name: string}>(), qc = useQueryClient();
    const [files, setFiles] = useState<FileEntry[]>([]), [uploading, setUploading] = useState(0);
    const tokens = useRef(new Set<string>()), alive = useRef(true), pendingUploads = useRef(0), initialized = useRef(false);
    const query = useQuery({queryKey: ["source-documents", project?.id], queryFn: () => api<SourceDocuments>(`/projects/${project!.id}/source-documents`), enabled: !!project, staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false});
    useEffect(() => {
        if (query.data && !query.isFetching && !initialized.current) {
            initialized.current = true;
            form.setFieldsValue({name: query.data.name});
            setFiles(query.data.documents.map(doc => ({key: doc.relative, name: doc.name, existing: doc.relative})));
        }
    }, [query.data, query.isFetching, form]);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            for (const token of tokens.current) void api(`/projects/uploads/${token}`, {method: "DELETE"}).catch(() => undefined);
        };
    }, []);
    const stage = async (file: File) => {
        if (!/\.(docx|zip)$/i.test(file.name)) {message.error("只支持 DOCX 和 ZIP 文件"); return;}
        pendingUploads.current++; setUploading(pendingUploads.current);
        try {
            const body = new FormData(); body.append("file", file);
            const result = await api<Staged>("/projects/uploads", {method: "POST", body});
            if (!alive.current) {void api(`/projects/uploads/${result.token}`, {method: "DELETE"}).catch(() => undefined); return;}
            tokens.current.add(result.token);
            setFiles(previous => [...previous, ...result.documents.map(doc => ({key: doc.id, name: doc.name, relative: doc.relative, token: result.token, id: doc.id}))]);
        } catch (error) {message.error(error instanceof Error ? error.message : "上传失败");}
        finally {pendingUploads.current--; if (alive.current) setUploading(pendingUploads.current);}
    };
    const names = files.map(file => file.name.normalize("NFC").toLowerCase()), duplicates = new Set(names.filter((name, i) => names.indexOf(name) !== i));
    const changed = Boolean(project && query.data && (files.length !== query.data.documents.length || files.some(file => !file.existing)));
    const save = useMutation({mutationFn: (name: string) => api<Project>(project ? `/projects/${project.id}` : "/projects/create", {
        method: project ? "PATCH" : "POST", body: JSON.stringify({name: name.trim(), sourceVersion: query.data?.sourceVersion,
            confirmSourceChange: true, documents: files.map(f => f.existing ? {existing: f.existing} : {token: f.token, id: f.id})})
    }), onSuccess: p => {
        void qc.invalidateQueries({queryKey: ["projects"]}); void qc.invalidateQueries({queryKey: ["project", p.id]});
        void qc.invalidateQueries({queryKey: ["source-documents", p.id]});
        message.success(project ? "项目已保存" : "项目已创建，导入完成后将自动执行"); onSaved(p);
    }});
    const submit = ({name}: {name: string}) => {
        if (!files.length || duplicates.size || pendingUploads.current || save.isPending || project && !query.data) return;
        if (changed && project?.hasHistory) Modal.confirm({title: "源文档已修改", content: "保存后将保留旧成果和历史记录，现有评审不再适用于新源文档。下一次执行将从新文档重新生成。", okText: "确认保存", cancelText: "继续编辑", onOk: () => save.mutateAsync(name)});
        else save.mutate(name);
    };
    return <Modal open title={project ? "编辑项目" : "新建项目"} width={720} okText={project ? "保存" : "创建项目"} cancelText="取消"
        confirmLoading={save.isPending} okButtonProps={{disabled: !files.length || !!duplicates.size || !!uploading || !!project && (!query.data || query.isFetching)}}
        cancelButtonProps={{disabled: save.isPending}} maskClosable={!save.isPending} closable={!save.isPending} keyboard={!save.isPending}
        onCancel={onClose} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" initialValues={{name: project?.name ?? ""}} onFinish={submit}>
            <Form.Item name="name" label="项目名称" rules={[{required: true, whitespace: true, message: "请输入项目名称"},{max: 100, message: "项目名称不能超过100个字符"}]}><Input placeholder="请输入项目名称" disabled={save.isPending}/></Form.Item>
            <Form.Item label="源文档" required>
                <Alert className="project-heading-hint-box" type="warning" showIcon message={<strong className="project-heading-hint">{projectHeadingHint}</strong>}/>
                {query.isLoading && project && <Spin/>}{query.error && <Alert type="error" message={query.error.message}/>}
                {!!files.length && <List className="project-file-list" size="small" dataSource={files} renderItem={file => <List.Item actions={[<Button key="delete" aria-label={`删除 ${file.name}`} danger type="text" icon={<DeleteOutlined/>} disabled={save.isPending} onClick={() => setFiles(previous => previous.filter(f => f.key !== file.key))}/>]}>
                    <Space><FileWordOutlined style={{color: "#1677ff"}}/><span className={duplicates.has(file.name.normalize("NFC").toLowerCase()) ? "duplicate-file" : ""}>{file.name}</span>
                        {file.relative && file.relative !== file.name && <small>{file.relative}</small>}</Space>
                </List.Item>}/>}
                {duplicates.size > 0 && <Alert type="error" message="存在同名 DOCX，请删除重复项后保存"/>}
                <Upload.Dragger accept=".docx,.zip" multiple showUploadList={false} disabled={save.isPending || !!project && (!query.data || query.isFetching)}
                    beforeUpload={file => {void stage(file); return false;}}>
                    <p className="ant-upload-drag-icon"><InboxOutlined/></p><p>点击或拖拽 DOCX / ZIP 文件至此处</p>
                    <p className="ant-upload-hint">ZIP 内的 DOCX 将自动提取，可持续添加或删除</p>
                </Upload.Dragger>
                {uploading > 0 && <p><Spin size="small"/> 正在处理 {uploading} 个上传文件...</p>}
            </Form.Item>
        </Form>{save.error && <Alert type="error" message={save.error.message}/>}
    </Modal>;
}
