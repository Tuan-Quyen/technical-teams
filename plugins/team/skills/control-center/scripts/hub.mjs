// The control center on this computer: a small server that shows the project's page and runs its clicks, and the wait
// that brings a click to the chat. Started by control.mjs (open, serve, wait). Nothing leaves this machine.
//   .team/control/server.json   {pid, port, token, build}; port and token stay the same, so an open tab finds the next server
//   .team/control/main.json     {session, pid, at}: the chat that takes the clicks; pid = its running `wait`, null = it is at work
//   .team/control/inbox/        briefs of clicks no chat has taken yet, one file each
// A click on the board or git (status, merge, cancel) is done by the server. One that needs Claude (start, fix, work,
// triage) becomes a brief in the inbox: `wait` prints it and ends, and the end of a background command wakes the chat.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ct from './control.mjs';
import { OPTIONS_PAGE } from '../../../tools/team-state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, 'control.mjs'), PAGE = join(HERE, '..', 'assets', 'control.html');
const HOUR = 3600e3;
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const drop = (f) => { try { unlinkSync(f); return true; } catch { return false; } };
const put = (f, x) => { const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(x), { mode: 0o600 }); renameSync(tmp, f); };
const at = (team, name) => join(ct.own(team), name);
const build = () => createHash('sha256').update([CLI, fileURLToPath(import.meta.url), PAGE, join(HERE, '../../../tools/team-state.mjs'), join(HERE, '../../triage-board/scripts/triage-board.mjs')].map((f) => f + statSync(f).mtimeMs).join()).digest('hex').slice(0, 12);

// ---- the designer's page of styles, while the user has not picked one ----
// The newest one, of this checkout or a worktree. It has an address of its own that does not give away the hub's key.
const design = (team) => [team, ...ct.trees(team).map((w) => w.there)].map((x) => join(x, 'work', OPTIONS_PAGE)).filter(existsSync).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] || null;
const designKey = (token) => createHash('sha256').update(`design ${token}`).digest('hex').slice(0, 24);

// ---- the inbox ----
const box = (team) => { const d = at(team, 'inbox'); mkdirSync(d, { recursive: true }); return d; };
const inbox = (team) => readdirSync(box(team)).filter((f) => f.endsWith('.json')).map((f) => join(box(team), f)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
// Whoever removes the file has the brief: two waits never both get it.
const take = (team) => inbox(team).flatMap((f) => { const x = readJson(f); return x && drop(f) ? [x] : []; });

// ---- the chat that takes the clicks ----
// waiting = its `wait` runs; busy = it took a click and works on it; none = a click stays in the inbox.
export function link(team) {
  const m = readJson(at(team, 'main.json'));
  if (!m) return 'none';
  return m.pid && ct.alive(m.pid) ? 'waiting' : Date.now() - new Date(m.at) < 2 * HOUR ? 'busy' : 'none';
}
// This chat holds the page and its wait is over: the Stop hook sends it back to wait again.
export function adrift(cwd, session) {
  const team = session && ct.mainTeam(cwd);
  if (!team || !existsSync(join(team, 'control', 'main.json'))) return false;
  return readJson(at(team, 'main.json'))?.session === session && link(team) === 'busy';
}
export async function wait(team, { session = process.env.CLAUDE_CODE_SESSION_ID || null, minutes = 115, every = 400 } = {}) {
  const f = at(team, 'main.json'), me = process.pid, until = Date.now() + minutes * 60e3, parent = process.ppid;
  put(f, { session, pid: me, at: new Date().toISOString() });
  const mine = () => readJson(f)?.pid === me, leave = () => { if (mine()) drop(f); };
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(s, () => { leave(); process.exit(0); });
  for (;;) {
    if (!mine()) return 'another wait took over the page: do nothing, do not wait again';
    const got = take(team);
    if (got.length) {
      put(f, { session, pid: null, at: new Date().toISOString() });
      return `the user clicked on the hub; carry these out (control-center Method 2), then wait again:\n${JSON.stringify(got, null, 2)}`;
    }
    if (process.ppid !== parent) { leave(); return ''; } // the chat is gone
    if (Date.now() > until) { leave(); return `no click for ${minutes} minutes: the page is let go. Say nothing and do not wait again; the next pipeline or /technical-team:control does.`; }
    await nap(every);
  }
}

// ---- the server ----
const LOCAL = '127.0.0.1';
export async function serve(team, { idle = 2 * HOUR } = {}) {
  const old = readJson(at(team, 'server.json')) || {}, token = old.token || randomBytes(18).toString('base64url'), made = build();
  let last = Date.now(), seen = null, port = 0, running = 0;
  const data = () => {
    if (!seen || Date.now() - seen.when > 700) {
      const s = { ...ct.snapshot(team), main: link(team), waiting: inbox(team).length, design: design(team) ? `/${designKey(token)}/` : null }, body = JSON.stringify(s);
      seen = { when: Date.now(), body, tag: `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"` };
    }
    return seen;
  };
  const hand = (all) => { for (const x of all) if (x.brief) put(join(box(team), `${x.id}.json`), { command: x.id, action: x.action, ...x.brief }); };
  const click = async (c) => {
    const r = await ct.dispatch(team, c, 'page');
    if (c.action === 'reject') drop(join(box(team), `${c.args?.cmd}.json`));
    hand([r, ...await ct.freed(team)]);
    const { brief, ...said } = r;
    return { ...said, main: link(team) };
  };
  const srv = createServer(async (q, a) => {
    const send = (code, body, type = 'application/json', more = {}) => { a.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', ...more }); a.end(body); };
    try {
      // Only this computer, by its own name (a foreign name that points here is refused), only with the token, and a click only from the page itself.
      const hosts = [`${LOCAL}:${port}`, `localhost:${port}`], url = new URL(q.url, `http://${LOCAL}`), [, key, what = ''] = url.pathname.split('/');
      if (!hosts.includes(q.headers.host)) return send(404, '{}');
      if (q.method === 'GET' && key === designKey(token) && !what) { const f = design(team); return f ? send(200, readFileSync(f), 'text/html', { 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }) : send(404, 'No styles to choose from: one was picked, or none is made yet.', 'text/plain'); }
      if (key !== token) return send(404, '{}');
      last = Date.now();
      if (q.method === 'GET') {
        if (what === 'ping') return send(200, JSON.stringify({ pid: process.pid, build: made }));
        if (what === 'data') { const d = data(); return q.headers['if-none-match'] === d.tag ? send(304) : send(200, d.body, undefined, { etag: d.tag }); }
        if (what === 'doc') return send(200, JSON.stringify(ct.readDoc(team, url.searchParams.get('path'))));
        if (!what) return url.pathname.endsWith('/') ? send(200, readFileSync(PAGE), 'text/html', { 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }) : send(302, '', undefined, { location: `/${token}/` });
      }
      if (q.method === 'POST' && hosts.some((h) => q.headers.origin === `http://${h}`) && /^application\/json\b/.test(q.headers['content-type'] || '')) {
        let text = '';
        for await (const x of q) { text += x; if (text.length > 65536) return send(413, '{}'); }
        if (what === 'do') { running++; try { const r = await click(JSON.parse(text)); seen = null; return send(200, JSON.stringify(r)); } finally { running--; last = Date.now(); } }
        if (what === 'stop' && !running) { send(200, '{}'); return srv.close(() => process.exit(0)), srv.closeAllConnections(); }
      }
      return send(404, '{}');
    } catch (e) { return send(400, JSON.stringify({ state: 'failed', note: String(e.message || e) })); }
  });
  const listen = (p) => new Promise((ok, no) => { srv.once('error', no); srv.listen(p, LOCAL, () => { srv.off('error', no); ok(srv.address().port); }); });
  port = await listen(old.port || 0).catch(() => listen(0));
  put(at(team, 'server.json'), { pid: process.pid, port, token, build: made });
  try { ct.trim(team); } catch { /* the log only stays long */ }
  // A batch the user queued starts when its blocker is merged, also when that was done in the chat.
  setInterval(() => { ct.freed(team).then(hand).catch(() => {}); if (!existsSync(team) || (!running && link(team) !== 'waiting' && Date.now() - last > idle)) process.exit(0); }, 15e3).unref();
  return { url: `http://localhost:${port}/${token}/`, close: () => { srv.close(); srv.closeAllConnections(); } };
}
const call = async (s, what, post) => {
  try { const r = await fetch(`http://${LOCAL}:${s.port}/${s.token}/${what}`, { signal: AbortSignal.timeout(3000), ...(post ? { method: 'POST', headers: { origin: `http://${LOCAL}:${s.port}`, 'content-type': 'application/json' }, body: '{}' } : {}) }); return r.ok ? await r.json() : null; } catch { return null; }
};
// The running server, or a new one: after an update of the plugin the old one is replaced (never in the middle of a merge).
export async function open(team) {
  if (process.env.CLAUDE_CODE_REMOTE === 'true') return 'hub: not here. This session runs in the cloud, and the page lives on the user\'s own computer. Carry on without it, do not wait.';
  const now = () => readJson(at(team, 'server.json')), say = () => `hub: http://localhost:${now().port}/${now().token}/\nchat: ${link(team)}${inbox(team).length ? `, ${inbox(team).length} click(s) not taken yet` : ''}${design(team) ? `\ndesign: http://localhost:${now().port}/${designKey(now().token)}/` : ''}`;
  const free = ct.claim(team, 'server');
  try {
    const s = now(), up = s && await call(s, 'ping');
    if (free && (!up || (up.build !== build() && await call(s, 'stop', true)))) {
      for (let n = 0; up && n < 20 && await call(s, 'ping'); n++) await nap(100);
      spawn(process.execPath, [CLI, 'serve', '--team', team], { detached: true, stdio: 'ignore', cwd: dirname(team) }).unref();
    }
    for (let n = 0; n < 60; n++) { const x = now(); if (x && await call(x, 'ping')) return say(); await nap(100); }
    throw new Error('the hub did not start: run `serve` in the foreground to see why');
  } finally { free?.(); }
}
