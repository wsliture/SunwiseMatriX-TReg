const runsSelect = document.querySelector('#runs');
const status = document.querySelector('#status');
const preview = document.querySelector('#preview');
const current = document.querySelector('#current');
const session = document.querySelector('#session');
const log = document.querySelector('#log');
const refresh = document.querySelector('#refresh');
const reload = document.querySelector('#reload');
const requirement = document.querySelector('#requirement');
const locate = document.querySelector('#locate');
let pendingId;
const emptyScenario = {projectId: 'matrix-iframe-demo-project', runId: null};

let config;
let runs = [];
let frame;
let retry;
let active = emptyScenario;

function showCurrent() {
  const fields = [
    ['父页面来源', location.origin],
    ['iframe 地址', config.url.href],
    ['项目 ID', active.projectId],
    ['运行 ID', active.runId ?? 'null'],
    ['运行状态', active.runStatus ?? '未运行'],
  ];
  current.replaceChildren(...fields.flatMap(([label, value]) => {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    return [term, description];
  }));
}

function record(direction, origin, data) {
  const entry = document.createElement('li');
  const meta = document.createElement('strong');
  meta.textContent = `${new Date().toLocaleTimeString()} · ${direction} · ${origin}`;
  const payload = document.createElement('pre');
  payload.textContent = JSON.stringify(data, (key, value) => key === 'token' ? '***' : value, 2);
  entry.append(meta, payload);
  log.prepend(entry);
  if (log.children.length > 100) log.lastElementChild.remove();
}

function bootstrap(target) {
  clearInterval(retry);
  pendingId = active.runId && target ? target : undefined;
  const message = {
    type: 'matrix:planning:bootstrap', projectId: active.projectId,
    runId: active.runId, token: config.token,
  };
  if (pendingId) message.openRequirementId = pendingId;
  const send = () => frame.contentWindow?.postMessage(message, config.url.origin);
  send();
  record('父 → iframe', config.url.origin, message);
  let remaining = 10;
  retry = setInterval(() => {
    send();
    if (--remaining === 0) clearInterval(retry);
  }, 500);
}

function loadFrame(scenario) {
  const target = requirement.value.trim();
  locate.disabled = true;
  pendingId = undefined;
  clearInterval(retry);
  active = scenario;
  session.hidden = true;
  showCurrent();
  const nextFrame = document.createElement('iframe');
  nextFrame.title = '测试需求工作台';
  nextFrame.src = config.url.href;
  nextFrame.addEventListener('load', () => {
    if (nextFrame !== frame) return;
    clearInterval(retry);
    locate.disabled = !scenario.runId;
    bootstrap(target);
  });
  frame = nextFrame;
  preview.replaceChildren(frame);
}

window.addEventListener('message', event => {
  if (!frame || event.source !== frame.contentWindow || event.origin !== config.url.origin) return;
  const data = event.data;
  if (data?.projectId !== active.projectId) return;
  if (data.type === 'matrix:planning:open-case') {
    if (!active.runId || data.planningRunId !== active.runId ||
        typeof data.caseId !== 'string' || !data.caseId.trim() || data.caseId.length > 200) return;
    record('iframe → 父', event.origin, data);
    session.textContent = '收到用例跳转请求 · 项目 ' + data.projectId + ' · 策划轮次 ' + data.planningRunId + ' · 目标用例 ' + data.caseId;
    session.hidden = false;
    return;
  }
  if (data.type === 'matrix:planning:item-opened') {
    if (!pendingId || data.itemId !== pendingId) return;
    clearInterval(retry);
    record('iframe → 父', event.origin, data);
    session.textContent = '已处理定位请求 · ' + data.itemId + '（结果以工作台为准）';
    session.hidden = false;
    pendingId = undefined;
    // 清除子页面的去重标记，便于再次定位同一编号。
    const reset = {type: 'matrix:planning:bootstrap', projectId: active.projectId, runId: active.runId, token: config.token};
    frame.contentWindow.postMessage(reset, config.url.origin);
    record('父 → iframe', config.url.origin, reset);
    return;
  }
  if (data.type !== 'matrix:planning:open-session' ||
      typeof data.sessionId !== 'string' || !data.sessionId.trim()) return;
  clearInterval(retry);
  record('iframe → 父', event.origin, data);
  session.textContent = '模拟会话已启动 · ' + data.sessionId;
  session.hidden = false;
});

async function refreshRuns() {
  refresh.disabled = true;
  try {
    const response = await fetch('/api/runs');
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    runs = data;
    runsSelect.length = 1;
    if (runs.length) {
      const groups = [
        {label: '已有运行', entries: runs.filter(run => run.runStatus === 'SUCCEEDED')},
        {label: '工作区已有成果（关联运行已取消）', entries: runs.filter(run => run.runStatus === 'CANCELLED')},
      ];
      for (const {label, entries} of groups) {
        if (!entries.length) continue;
        const group = document.createElement('optgroup');
        group.label = label;
        for (const run of entries) {
          const finished = run.finishedAt ? new Date(run.finishedAt).toLocaleString() : '无完成时间';
          group.append(new Option(`${run.projectName} · ${run.runId} · ${finished}`, run.runId));
        }
        runsSelect.append(group);
      }
    }
    const selected = runs.find(run => run.runId === active.runId);
    runsSelect.value = selected?.runId ?? '';
    if (active.runId !== null && !selected) loadFrame(emptyScenario);
    status.textContent = runs.length ? `已读取 ${runs.length} 条可查看记录` : '暂无可选的成功运行';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

try {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error('无法读取测试台配置');
  const data = await response.json();
  config = {url: new URL(data.reviewUrl), token: data.token};
  runsSelect.addEventListener('change', () => loadFrame(runs.find(run => run.runId === runsSelect.value) ?? emptyScenario));
  refresh.addEventListener('click', refreshRuns);
  reload.addEventListener('click', () => loadFrame(active));
  document.querySelector('#clear').addEventListener('click', () => log.replaceChildren());
  locate.addEventListener('click', () => {
    session.hidden = true;
    bootstrap(requirement.value.trim());
  });
  requirement.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) locate.click();
  });
  reload.disabled = false;
  loadFrame(emptyScenario);
  void refreshRuns();
} catch (error) {
  status.textContent = error.message;
}
