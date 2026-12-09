import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3002);
const reviewUrl = new URL(process.env.REVIEW_URL || 'http://localhost:8080/projects/review');
if (!['http:', 'https:'].includes(reviewUrl.protocol) || reviewUrl.username || reviewUrl.password) {
  throw new Error('REVIEW_URL 必须是无凭据的 HTTP(S) 地址');
}

const token = 'matrix-iframe-demo-token';
const pool = process.env.DATABASE_URL ? new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  options: '-c default_transaction_read_only=on',
  connectionTimeoutMillis: 3000,
  statement_timeout: 5000,
}) : null;
pool?.on('error', () => console.error('运行列表数据库连接已断开'));

const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/style.css', 'style.css', 'text/css'],
].map(async ([route, file, type]) => [route, {type, bytes: await readFile(new URL(file, import.meta.url))}])));

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > 4096) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function listRuns(res) {
  if (!pool) return json(res, 503, {message: '未配置 DATABASE_URL'});
  try {
    const {rows} = await pool.query(`
      SELECT p.name AS "projectName", m."externalProjectId" AS "projectId",
             m."runId", r."finishedAt", r.status AS "runStatus"
      FROM "MatrixPlanningRun" m
      JOIN "Phase2Run" r ON r.id = m."phase2RunId" AND r."projectId" = m."projectId"
      JOIN "Project" p ON p.id = m."projectId"
      WHERE m."toolId" = 'planning' AND p.source = 'MATRIX' AND (
        r.status = 'SUCCEEDED' OR (
          r.status = 'CANCELLED' AND p.status = 'READY_FOR_REVIEW'
          AND EXISTS (SELECT 1 FROM "Phase2Run" saved WHERE saved."projectId" = p.id AND saved.status = 'SUCCEEDED')
          AND EXISTS (SELECT 1 FROM "TestRequirementNode" node WHERE node."projectId" = p.id)
        )
      )
      ORDER BY r."finishedAt" DESC NULLS LAST, r."createdAt" DESC, m."runId"
    `);
    return json(res, 200, rows);
  } catch {
    return json(res, 503, {message: '无法读取运行列表，请检查数据库连接和查询权限'});
  }
}

async function startSession(req, res) {
  if (req.headers['x-access-token'] !== token) {
    return json(res, 401, {success: false, code: 401, message: '模拟 token 无效'});
  }
  let body;
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, {success: false, code: 400, message: '请求体无效'});
  }
  if (body?.toolId !== 'planning' || typeof body.projectId !== 'string' || !body.projectId.trim()) {
    return json(res, 400, {success: false, code: 400, message: '需要项目 ID 和 planning 工具 ID'});
  }
  return json(res, 200, {success: true, code: 200, message: '', result: {
    projectId: body.projectId, sessionId: randomUUID(),
  }});
}

createServer(async (req, res) => {
  const {pathname} = new URL(req.url, 'http://localhost');
  if (req.method === 'GET') {
    if (pathname === '/api/config') return json(res, 200, {reviewUrl: reviewUrl.href, token});
    if (pathname === '/api/runs') return listRuns(res);
    const asset = assets.get(pathname);
    if (asset) {
      res.writeHead(200, {'Content-Type': asset.type + '; charset=utf-8', 'Cache-Control': 'no-store'});
      return res.end(asset.bytes);
    }
  }
  if (req.method === 'POST' && pathname === '/matrix/tools/sessions/start') return startSession(req, res);
  return json(res, 404, {message: '接口不存在'});
}).listen(port, host, () => console.log(`Matrix iframe 联调测试台 http://${host}:${port}/`));
