import {useRef, useState} from "react";
import {Button, Modal, Alert} from "antd";
import {CheckOutlined, CloseOutlined, FileWordOutlined, UploadOutlined, WarningOutlined} from "@ant-design/icons";
import "./ProjectLayout.css";

export function validateRequirementUpload(file: Pick<File, "name" | "size">) {
    if (!/\.docx$/i.test(file.name)) return "请选择 DOCX 文件，不支持其他格式。";
    if (!file.size || file.size > 32 * 1024 * 1024) return "请选择非空且不超过 32 MiB 的 DOCX 文件。";
    return undefined;
}

export function RequirementUploadModal({open, disabled, loading, onCancel, onConfirm}: {
    open: boolean; disabled: boolean; loading: boolean; onCancel: () => void; onConfirm: (file: File) => void;
}) {
    const input = useRef<HTMLInputElement>(null), [file, setFile] = useState<File>(), [error, setError] = useState<string>(), [dragging, setDragging] = useState(false);
    const select = (files: FileList | File[]) => {
        if (loading || disabled) return;
        if (files.length !== 1) {setError("每次只能上传一份 DOCX 文档。"); return;}
        const next = files[0], problem = validateRequirementUpload(next);
        setError(problem);
        if (!problem) setFile(next);
    };
    return <Modal open={open} width={920} className="requirement-upload-modal" title={<><UploadOutlined/> 上传需求文档同步更新</>}
        onCancel={onCancel} closable={!loading} maskClosable={false} keyboard={!loading}
        footer={<div className="requirement-upload-footer"><span>确认后将覆盖当前测试需求文档并同步重建</span><Button disabled={loading} onClick={onCancel}>取消</Button><Button type="primary" icon={<CheckOutlined/>} disabled={!file || Boolean(error) || disabled} loading={loading} onClick={() => {if (file && !error && !disabled) onConfirm(file)}}>确认上传并覆盖同步</Button></div>}>
        <div className="requirement-upload-notice"><WarningOutlined/><div><strong>上传须知与覆盖新增说明</strong><ol>
            <li><b>格式要求：</b>仅支持通过平台「下载需求文档」导出并在 Word 中编辑保存的 .docx 文档（不支持 .doc、.txt 等其他格式）。</li>
            <li><b>覆盖原有需求：</b>上传文档将整份替换当前测试需求文档，按需求标识更新对应需求描述、附表及章节说明；上传稿中缺失的非功能章节将被清空。</li>
            <li><b>新增需求：</b>上传稿内符合文档格式的新需求标识将导入对应章节。未包含在上传稿中的旧需求不会保留，原文追溯关系根据上传稿的覆盖表重新建立。旧版本可在历史版本中查看。</li>
        </ol></div></div>
        <input ref={input} type="file" accept=".docx" aria-label="选择需求 DOCX 文件" hidden onChange={e => {if (e.currentTarget.files?.length) select(e.currentTarget.files); e.currentTarget.value = ""}}/>
        <div className={`requirement-upload-drop ${dragging ? "is-dragging" : ""}`} onClick={() => {if (!disabled && !loading) input.current?.click()}} onDragOver={e => {e.preventDefault(); if (!disabled && !loading) setDragging(true)}} onDragLeave={() => setDragging(false)} onDrop={e => {e.preventDefault(); setDragging(false); select(e.dataTransfer.files)}}>
            <span className="requirement-upload-icon"><FileWordOutlined/></span>
            <strong>{file ? file.name : "点击选择本地文件，或将 .docx 文档拖拽至此区域"}</strong>
            <span>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MiB` : "仅限通过平台下载后由 Word 编辑保存的 .docx 文档"}</span>
            <div className="requirement-upload-file-actions" onClick={e => e.stopPropagation()}><Button icon={<UploadOutlined/>} disabled={disabled || loading} onClick={() => input.current?.click()}>{file ? "重新选择文件" : "选择或拖拽 .docx 文件"}</Button>
                {file && <Button icon={<CloseOutlined/>} disabled={loading} onClick={() => {setFile(undefined); setError(undefined)}}>移除</Button>}</div>
        </div>
        {error && <Alert type="error" showIcon message={error}/>}
        {disabled && !loading && <Alert type="warning" showIcon message="当前文档状态已变化，请关闭弹窗后重新尝试上传。"/>}
    </Modal>
}
