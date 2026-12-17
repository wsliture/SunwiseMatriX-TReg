"""Local TC traceability stub. Requires only Python 3.8+."""
import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def mappings(prefix):
    statuses = ["已通过", "未通过", "待执行", "阻塞", "未判定", "已通过"] * 4
    statuses += ["已通过", "待执行", "未通过", "未判定", "已通过", "待执行"]
    subjects = ["采集数据", "检查采集周期", "遥测帧校验", "时钟同步", "通信超时恢复",
                "总线复位", "中断响应", "数据包解析", "温度越限报警", "电源状态查询",
                "异常指令处理", "缓存区溢出保护", "启动自检", "多通道切换", "串口接收"]
    rows = []
    for i, subject in enumerate(subjects):
        tr = f"{prefix}-{i + 1:03d}"
        cases = [{"caseId": f"TC-{tr}-{j + 1:02d}", "caseName": subject + " — " + scenario,
                  "status": statuses[2 * i + j]}
                 for j, scenario in enumerate(["正常激励", "异常参数"])]
        rows.append({tr: cases})
    first = rows[0][f"{prefix}-001"]
    first[1]["caseName"] += "（连续多周期输入异常数据时检查故障标志、数据完整性及自动恢复行为）"
    rows[1][f"{prefix}-002"].append(first[1])
    rows.append({f"{prefix}-016": []})
    return rows


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body):
        payload = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_POST(self):
        if self.path != "/api/traceability":
            return self.reply(404, {"message": "路径不存在"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536:
                raise ValueError
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or not all(
                isinstance(data.get(k), str) and data[k].strip() for k in ("projectId", "planningRunId")
            ):
                raise ValueError
        except ValueError:
            return self.reply(400, {"message": "需要 projectId 和 planningRunId 字符串"})
        mode = self.server.mode
        if mode == "bad-request":
            return self.reply(400, {"message": "模拟参数错误"})
        if mode == "unbound":
            return self.reply(404, {"statusCode": 404, "error_code": "MATRIX_PROJECT_UNBOUND",
                                    "message": "项目未绑定"})
        if mode == "not-found":
            return self.reply(404, {"error_code": "NOT_FOUND", "message": "资源不存在"})
        if mode == "conflict":
            return self.reply(409, {"message": "模拟数据不一致"})
        if mode == "invalid":
            return self.reply(200, {"result": self.server.rows})
        if mode == "unpublished":
            return self.reply(404, {"statusCode": 404, "error_code": "MATRIX_DESIGN_NOT_PUBLISHED",
                                    "message": "该测试策划轮次尚无成功发布的动态测试用例"})
        if mode == "error":
            return self.reply(503, {"message": "模拟服务不可用"})
        if mode == "timeout":
            time.sleep(12)
        self.reply(200, [] if mode == "empty" else self.server.rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18081)
    parser.add_argument("--prefix", default="TR-JK")
    parser.add_argument("--mode", default="normal", choices=[
        "normal", "empty", "bad-request", "unbound", "unpublished", "not-found",
        "conflict", "error", "timeout", "invalid"
    ])
    args = parser.parse_args()
    with ThreadingHTTPServer((args.host, args.port), Handler) as server:
        server.rows = mappings(args.prefix)
        server.mode = args.mode
        print(f"http://{args.host}:{args.port}/api/traceability ({args.mode})", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
