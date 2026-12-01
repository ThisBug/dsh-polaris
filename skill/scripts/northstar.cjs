#!/usr/bin/env node
/**
 * northstar CLI —— 与 DSH 插件共用同一个 ledger.json，但只依赖 node。
 *
 * 用法：
 *   node northstar.cjs status  [--ws <path>] [--json]
 *   node northstar.cjs list    [--ws <path>] [--status doing] [--json]
 *   node northstar.cjs add     --title T --source S --detail D [--id ID] [--status todo]
 *   node northstar.cjs update  --id ID [--status doing] [--result R] [--evidence E] [--reopen]
 *   node northstar.cjs deviate --what W [--red R1] [--id ID]
 *   node northstar.cjs goal    [--north-star TEXT] [--add-red "R4: ..."] [--reset-red]
 *   node northstar.cjs red     --op add|update|delete --id R4 [--text "..."]
 *   node northstar.cjs pause | resume      （项目级暂停红线注入）
 *
 * 环境：
 *   NORTHSTAR_FILE  台账路径，默认 ~/.dsh/northstar/ledger.json
 *   NORTHSTAR_WS    项目路径，默认当前工作目录
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ACT_CAP = 500;
const SCHEMA_VERSION = 2;
const DEFAULT_RED_LINES = [
  { id: 'R1', text: '不允许用 SQL / 脚本 / 业务接口造业务单据；业务数据只能由页面录入' },
  { id: 'R2', text: '不允许新建计划文档；要做的事只能登记进台账' },
  { id: 'R3', text: '不允许跳过登录页取证（注入 token / impersonate）' }
];

const FILE = process.env.NORTHSTAR_FILE || path.join(os.homedir(), '.dsh', 'northstar', 'ledger.json');
const WS = norm(process.env.NORTHSTAR_WS || process.cwd());

function norm(k) { return String(k || '').replace(/\\/g, '/').replace(/\/+$/, ''); }
function nowIso() { return new Date().toISOString(); }
function blankWs() {
  return { northStar: '', redLines: DEFAULT_RED_LINES.map(r => ({ ...r })), ledger: [], deviations: [], activity: [], sessionNames: {}, meta: { reads: {}, rev: 0 }, paused: false };
}
function load() {
  try {
    if (!fs.existsSync(FILE)) return { version: SCHEMA_VERSION, updatedAt: nowIso(), workspaces: {} };
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!d || typeof d !== 'object' || !d.workspaces) return { version: SCHEMA_VERSION, updatedAt: nowIso(), workspaces: {} };
    return d;
  } catch (e) {
    return { version: SCHEMA_VERSION, updatedAt: nowIso(), workspaces: {}, _err: String(e && e.message || e) };
  }
}
function save(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  data.updatedAt = nowIso();
  const tmp = FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}
function ensure(data, key) {
  key = norm(key);
  if (!data.workspaces[key]) {
    // 迁移同项目不同分隔符分区
    for (const k of Object.keys(data.workspaces)) {
      if (norm(k) === key && k !== key) {
        data.workspaces[key] = data.workspaces[k];
        delete data.workspaces[k];
        break;
      }
    }
  }
  if (!data.workspaces[key]) data.workspaces[key] = blankWs();
  const ws = data.workspaces[key];
  if (!Array.isArray(ws.ledger)) ws.ledger = [];
  if (!Array.isArray(ws.redLines)) ws.redLines = [];
  if (!Array.isArray(ws.deviations)) ws.deviations = [];
  if (!Array.isArray(ws.activity)) ws.activity = [];
  if (!ws.meta || typeof ws.meta !== 'object') ws.meta = { reads: {}, rev: 0 };
  if (!ws.sessionNames || typeof ws.sessionNames !== 'object') ws.sessionNames = {};
  if (typeof ws.northStar !== 'string') ws.northStar = '';
  return ws;
}
const ACT_TEXT = {
  read: () => '读取台账（目标·红线·进度）',
  check: d => (d ? '开工校验：' + d : '开工校验'),
  update: d => '回写台账 ' + d,
  add: d => '登记台账 ' + d,
  goal: d => d || '修改目标',
  redline: d => d || '修改红线',
  deviate: d => '记录偏离 ' + d,
  session: d => d || '命名会话',
  pause: d => d || '暂停红线注入'
};
function actText(k, d) { const f = ACT_TEXT[k]; return f ? f(String(d || '')) : String(d || k); }
function logAct(ws, kind, detail, who) {
  ws.activity.push({ at: nowIso(), kind, detail: String(detail || '').slice(0, 80), text: actText(kind, detail), session: 'cli', name: who || 'CLI', origin: 'cli' });
  if (ws.activity.length > ACT_CAP) ws.activity = ws.activity.slice(-ACT_CAP);
  ws.meta.rev = (ws.meta.rev || 0) + 1;
}
function counts(ws) {
  const c = { total: ws.ledger.length, todo: 0, doing: 0, done: 0, blocked: 0, void: 0 };
  for (const it of ws.ledger) { const s = String(it.status || 'todo'); c[s] = (c[s] || 0) + 1; }
  return c;
}

// ---- 参数解析 ----
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else { out[k] = next; i++; }
    } else out._.push(a);
  }
  return out;
}
const A = parseArgs(process.argv.slice(2));
const CMD = A._[0] || 'status';
const WSKEY = norm(A.ws || WS);
const JSONOUT = !!A.json;

function print(obj) {
  if (JSONOUT) { console.log(JSON.stringify(obj, null, 2)); return; }
  console.log(typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
}
function fail(msg) { console.error('ERROR: ' + msg); process.exit(1); }

// ---- 命令 ----
const data = load();
const ws = ensure(data, WSKEY);

if (CMD === 'status') {
  const c = counts(ws);
  const open = ws.ledger.filter(x => ['todo', 'doing', 'blocked'].indexOf(String(x.status || 'todo')) >= 0);
  const out = {
    file: FILE, workspace: WSKEY, paused: !!ws.paused,
    northStar: ws.northStar, redLines: ws.redLines, counts: c,
    doing: open.filter(x => x.status === 'doing').map(x => ({ id: x.id, title: x.title })),
    todo: open.filter(x => x.status === 'todo').slice(0, 20).map(x => ({ id: x.id, title: x.title })),
    deviationsOpen: ws.deviations.filter(x => x.status !== 'resolved').length,
    activity: ws.activity.length
  };
  if (JSONOUT) return print(out);
  const L = [];
  L.push('# 北极星 · ' + WSKEY + (ws.paused ? '（已暂停红线注入）' : ''));
  L.push('');
  L.push('**目标**：' + (ws.northStar || '（未设置）'));
  L.push('');
  L.push('**红线**：');
  ws.redLines.forEach(r => L.push('- ' + r.id + ' ' + r.text));
  L.push('');
  L.push('**进度**：' + c.done + '/' + c.total + ' 完成（doing ' + c.doing + '，blocked ' + c.blocked + '）');
  if (out.doing.length) { L.push(''); L.push('**进行中**：'); out.doing.forEach(x => L.push('- ' + x.id + ' ' + x.title)); }
  if (out.todo.length) { L.push(''); L.push('**待办（前 20）**：'); out.todo.forEach(x => L.push('- ' + x.id + ' ' + x.title)); }
  if (out.deviationsOpen) { L.push(''); L.push('**未处理偏离**：' + out.deviationsOpen + ' 条'); }
  print(L.join('\n'));
}
else if (CMD === 'list') {
  let rows = ws.ledger;
  if (A.status) rows = rows.filter(x => String(x.status) === String(A.status));
  print(JSONOUT ? rows : rows.map(x => x.id + ' [' + (x.status || 'todo') + '] ' + x.title).join('\n'));
}
else if (CMD === 'add') {
  const title = String(A.title || '').trim();
  const source = String(A.source || '').trim();
  const detail = String(A.detail || '').trim();
  const status = String(A.status || 'todo').trim();
  if (!title) fail('缺少 --title');
  if (!source) fail('缺少 --source（来源：用户指令/计划批次/评审意见）');
  if (!detail) fail('缺少 --detail（详情与验收标准）');
  if (['todo', 'doing', 'blocked'].indexOf(status) < 0) fail('add 的 --status 只能是 todo/doing/blocked（done 请用 update 回写 result）');
  const id = String(A.id || '').trim() || ('T' + (ws.ledger.length + 1));
  if (ws.ledger.some(x => x.id === id)) fail('已存在 ' + id + '（' + (ws.ledger.find(x => x.id === id).title || '') + '）');
  ws.ledger.push({ id, title, status, source, detail, evidence: A.evidence || '', note: '', result: '', updatedAt: nowIso(), history: [{ at: nowIso(), from: '', to: status, by: 'cli', via: 'add' }] });
  logAct(ws, 'add', id + '（' + status + '）');
  save(data);
  print('ok add ' + id);
}
else if (CMD === 'update') {
  const it = ws.ledger.find(x => x.id === String(A.id || ''));
  if (!it) fail('未找到 ' + A.id);
  const ST = ['todo', 'doing', 'done', 'blocked', 'void'];
  if (A.status && ST.indexOf(String(A.status)) < 0) fail('非法状态 ' + A.status + '（可选 ' + ST.join('/') + '）');
  if (String(it.status) === 'void' && A.status && String(A.status) !== 'void' && !A.reopen) fail('该台账项已作废（void），确需重开请加 --reopen');
  const closing = ['done', 'blocked', 'void'].indexOf(String(A.status)) >= 0;
  if (closing && !String(A.result || '').trim()) fail('收尾回写（status=' + A.status + '）必须填 --result');
  const from0 = String(it.status || 'todo');
  const to0 = String(A.status || from0);
  if (A.result !== undefined) it.result = String(A.result);
  if (A.evidence !== undefined) it.evidence = String(A.evidence);
  if (A.note !== undefined) it.note = String(A.note);
  if (A.title !== undefined) it.title = String(A.title);
  if (!Array.isArray(it.history)) it.history = [];
  if (from0 !== to0 || A.result !== undefined) {
    it.history.push({ at: nowIso(), from: from0, to: to0, by: 'cli', via: 'update', result: String(A.result || '').slice(0, 200) });
    if (it.history.length > 50) it.history = it.history.slice(-50);
  }
  it.status = to0;
  it.updatedAt = nowIso();
  logAct(ws, 'update', it.id + ' → ' + to0);
  save(data);
  print('ok update ' + it.id + ' -> ' + to0);
}
else if (CMD === 'deviate') {
  const what = String(A.what || '').trim();
  if (!what) fail('缺少 --what');
  const rec = { at: nowIso(), what, redLine: String(A.red || ''), id: String(A.id || ''), status: 'open', by: 'cli' };
  ws.deviations.push(rec);
  logAct(ws, 'deviate', (rec.redLine || '-') + ' ' + what.slice(0, 40));
  if (rec.id) {
    const it = ws.ledger.find(x => x.id === rec.id);
    if (it) { it.status = 'void'; it.note = '因偏离作废：' + what; it.updatedAt = nowIso(); }
  }
  save(data);
  print('ok deviate ' + (rec.redLine || '-') + ' ' + what);
}
else if (CMD === 'resolve-dev') {
  const at = String(A.at || '');
  const rec = ws.deviations.find(x => String(x.at) === at);
  if (!rec) fail('未找到该偏离记录（用 status --json 看 at 字段）');
  rec.status = 'resolved';
  rec.resolvedAt = nowIso();
  logAct(ws, 'deviate', '标记偏离已处理：' + String(rec.what || '').slice(0, 40));
  save(data);
  print('ok resolved');
}
else if (CMD === 'goal') {
  if (A['north-star'] !== undefined) { ws.northStar = String(A['north-star']); logAct(ws, 'goal', '修改目标'); }
  if (A['reset-red']) { ws.redLines = DEFAULT_RED_LINES.map(r => ({ ...r })); logAct(ws, 'redline', '恢复默认红线'); }
  if (A['add-red']) {
    const raw = String(A['add-red']).trim();
    const m = raw.match(/^(R[0-9]+)\s*[:：]\s*(.+)$/);
    ws.redLines.push({ id: m ? m[1] : 'R' + (ws.redLines.length + 1), text: m ? m[2] : raw });
    logAct(ws, 'redline', '新增红线 ' + raw.slice(0, 30));
  }
  save(data);
  print('ok goal');
}
else if (CMD === 'red') {
  const op = String(A.op || 'add');
  if (op === 'add') {
    const id = String(A.id || ('R' + (ws.redLines.length + 1)));
    ws.redLines.push({ id, text: String(A.text || '') });
    logAct(ws, 'redline', '新增红线 ' + id);
  } else if (op === 'update') {
    const r = ws.redLines.find(x => x.id === String(A.id));
    if (!r) fail('无此红线 ' + A.id);
    r.text = String(A.text || '');
    logAct(ws, 'redline', '修改红线 ' + A.id);
  } else if (op === 'delete') {
    ws.redLines = ws.redLines.filter(x => x.id !== String(A.id));
    logAct(ws, 'redline', '删除红线 ' + A.id);
  } else fail('--op 只能是 add/update/delete');
  save(data);
  print('ok red ' + op);
}
else if (CMD === 'pause' || CMD === 'resume') {
  ws.paused = (CMD === 'pause');
  logAct(ws, 'pause', ws.paused ? '暂停红线注入' : '恢复红线注入');
  save(data);
  print('ok ' + CMD);
}
else if (CMD === 'tail') {
  const n = Number(A.n || 20);
  print(ws.activity.slice(-n).map(a => String(a.at).slice(5, 16).replace('T', ' ') + ' [' + (a.kind || '') + '] ' + (a.text || a.detail || '')).join('\n'));
}
else {
  fail('未知命令 ' + CMD + '（可用：status/list/add/update/deviate/resolve-dev/goal/red/pause/resume/tail）');
}
