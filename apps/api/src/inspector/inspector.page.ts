/** Inspector UI: one HTML page and one script, served by the API. No build step, no framework. */

export const INSPECTOR_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Gaskiya inspector</title>
<style>
  :root { --ever:#0b2f29; --em:#047857; --gold:#c8a05a; --ivory:#f7f5ee; --line:#dedad0; --muted:#4b5550; --bad:#b42318; --warn:#8a5a00; }
  * { box-sizing:border-box; }
  body { margin:0; font:14px/1.45 Inter, ui-sans-serif, system-ui, sans-serif; background:var(--ivory); color:#1a1f1d; }
  header { background:var(--ever); color:#fff; padding:12px 20px; display:flex; gap:16px; align-items:center; flex-wrap:wrap; }
  header h1 { font-size:17px; margin:0; font-weight:600; }
  header h1 span { color:var(--gold); }
  header .spacer { flex:1; }
  header label { font-size:13px; display:flex; gap:6px; align-items:center; }
  button { font:inherit; border:1px solid var(--line); background:#fff; border-radius:6px; padding:5px 10px; cursor:pointer; }
  header button { background:transparent; color:#fff; border-color:rgba(255,255,255,.35); }
  nav { display:flex; gap:4px; padding:10px 20px 0; flex-wrap:wrap; border-bottom:1px solid var(--line); background:#fff; }
  nav button { border:none; border-bottom:2px solid transparent; border-radius:0; background:none; padding:8px 12px; color:var(--muted); }
  nav button[aria-selected=true] { color:var(--em); border-bottom-color:var(--em); font-weight:600; }
  nav .count { font-size:12px; margin-left:4px; color:var(--muted); }
  main { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:0; height:calc(100dvh - 104px); }
  @media (max-width: 900px) { main { grid-template-columns:1fr; height:auto; } }
  #list { overflow:auto; border-right:1px solid var(--line); }
  table { width:100%; border-collapse:collapse; }
  th, td { text-align:left; padding:7px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { font-size:12px; color:var(--muted); font-weight:600; position:sticky; top:0; background:var(--ivory); }
  tbody tr { cursor:pointer; background:#fff; }
  tbody tr:hover, tbody tr[aria-selected=true] { background:#eef6f2; }
  td.sum { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12.5px; word-break:break-all; }
  td.num, td.time { white-space:nowrap; color:var(--muted); font-size:12.5px; }
  .badge { display:inline-block; font-size:12px; padding:1px 7px; border-radius:999px; border:1px solid var(--line); background:#fff; white-space:nowrap; }
  .badge.bad { color:var(--bad); border-color:#f1b8b2; background:#fdf1f0; }
  .badge.warn { color:var(--warn); border-color:#ecd29c; background:#fdf7e8; }
  .badge.ok { color:var(--em); border-color:#a9dcc4; background:#eef8f3; }
  #detail { overflow:auto; padding:16px 20px; }
  #detail h2 { font-size:15px; margin:0 0 4px; word-break:break-all; }
  #detail .meta { color:var(--muted); font-size:12.5px; margin-bottom:12px; }
  #detail h3 { font-size:13px; margin:18px 0 6px; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; }
  pre { background:#fff; border:1px solid var(--line); border-radius:6px; padding:10px 12px; overflow:auto; font-size:12.5px; margin:0; white-space:pre-wrap; word-break:break-word; }
  .empty { color:var(--muted); padding:24px; }
  .more { padding:12px; text-align:center; }
  .code { font:600 28px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing:.15em; color:var(--ever); background:#fff; border:1px solid var(--line); border-radius:6px; padding:8px 14px; display:inline-block; }
  .links a { color:var(--em); word-break:break-all; }
  .links li { margin:4px 0; }
  .note { font-size:12px; color:var(--muted); padding:8px 20px; background:#fff; border-bottom:1px solid var(--line); }
</style>
</head>
<body>
<header>
  <h1>Gaskiya<span>.</span> inspector</h1>
  <div class="spacer"></div>
  <label><input type="checkbox" id="live" checked> Live</label>
  <button id="refresh" type="button">Refresh</button>
  <button id="clear" type="button">Clear all</button>
</header>
<nav id="tabs" role="tablist" aria-label="Entry type"></nav>
<div class="note" id="note">Kept for 48 hours. Request and response bodies, query values, cookies, tokens and codes are never recorded.</div>
<main>
  <section id="list" aria-label="Entries"></section>
  <section id="detail" aria-label="Entry detail" aria-live="polite"><p class="empty">Pick an entry to see its details.</p></section>
</main>
<script src="/inspector/app.js" defer></script>
</body>
</html>`;

export const INSPECTOR_JS = `(() => {
  'use strict';
  const TYPES = [['REQUEST','Requests'],['QUERY','Queries'],['JOB','Jobs'],['NOTIFICATION','Notifications'],['PAYMENT','Payments'],['EXCEPTION','Exceptions']];
  const state = { type: 'REQUEST', entries: [], selected: null, counts: {}, mail: { enabled: false, messages: [] } };
  const $ = (id) => document.getElementById(id);
  const NOTE = $('note').textContent;
  const MAIL_NOTE = 'Local development only. Full emails, codes included, kept in memory by the API (last 100): never saved, gone when the API restarts.';
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const kid of kids) if (kid != null) n.append(kid);
    return n;
  };
  const fmtTime = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fmtMs = (ms) => ms == null ? '' : ms < 1000 ? Math.round(ms * 10) / 10 + ' ms' : (ms / 1000).toFixed(2) + ' s';
  const badge = (e) => {
    if (!e.status) return null;
    const s = e.status;
    const cls = /^5|failed|slow|FAILED|BLOCKED/.test(s) ? (s === 'slow' ? 'warn' : 'bad') : /^4/.test(s) ? 'warn' : 'ok';
    return el('span', { class: 'badge ' + cls, text: s });
  };
  async function api(path, opts) {
    const r = await fetch('/inspector/api' + path, { credentials: 'same-origin', ...opts });
    if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
    return r.status === 204 ? null : r.json();
  }
  function renderTabs() {
    const nav = $('tabs'); nav.replaceChildren();
    for (const [t, label] of TYPES) {
      nav.append(el('button', { role: 'tab', 'aria-selected': String(t === state.type), onclick: () => { state.type = t; state.selected = null; load(); } },
        label, el('span', { class: 'count', text: '(' + (state.counts[t] ?? 0) + ')' })));
    }
    if (state.mail.enabled) {
      nav.append(el('button', { role: 'tab', 'aria-selected': String(state.type === 'MAIL'), onclick: () => { state.type = 'MAIL'; state.selected = null; load(); } },
        'Mail', el('span', { class: 'count', text: '(' + state.mail.messages.length + ')' })));
    }
    $('note').textContent = state.type === 'MAIL' ? MAIL_NOTE : NOTE;
  }
  function renderMailList() {
    const box = $('list');
    const msgs = state.mail.messages;
    if (!msgs.length) { box.replaceChildren(el('p', { class: 'empty', text: 'No emails yet. Sign up, reset a password or send an invite and it appears here.' })); return; }
    const tbody = el('tbody');
    for (const m of msgs) {
      tbody.append(el('tr', { 'aria-selected': String(state.selected === m.id), tabindex: '0', onclick: () => selectMail(m.id), onkeydown: (ev) => { if (ev.key === 'Enter') selectMail(m.id); } },
        el('td', { class: 'sum', text: m.subject }), el('td', { class: 'sum', text: m.to }), el('td', { class: 'time', text: fmtTime(m.sentAt) })));
    }
    box.replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Subject' }), el('th', { text: 'To' }), el('th', { text: 'When (Lagos)' }))), tbody));
  }
  function selectMail(id) {
    state.selected = id;
    renderMailList();
    const m = state.mail.messages.find((x) => x.id === id);
    if (!m) return;
    const kids = [el('h2', { text: m.subject }), el('div', { class: 'meta', text: ['To ' + m.to, m.template, fmtTime(m.sentAt), 'not sent (log driver)'].join(' · ') })];
    const code = m.text.match(/\\b(\\d{6})\\b/);
    if (code) kids.push(el('h3', { text: 'Code' }), el('div', { class: 'code', text: code[1] }));
    const links = [...new Set(m.text.match(/https?:\\/\\/[^\\s<>"]+/g) || [])];
    if (links.length) kids.push(el('h3', { text: 'Links' }), el('ul', { class: 'links' }, ...links.map((u) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: u })))));
    kids.push(el('h3', { text: 'Email text' }), el('pre', { text: m.text }));
    $('detail').replaceChildren(...kids);
  }
  function renderList(hasMore) {
    const box = $('list');
    if (!state.entries.length) { box.replaceChildren(el('p', { class: 'empty', text: 'Nothing recorded yet.' })); return; }
    const tbody = el('tbody');
    for (const e of state.entries) {
      tbody.append(el('tr', { 'aria-selected': String(state.selected === e.id), tabindex: '0', onclick: () => select(e.id), onkeydown: (ev) => { if (ev.key === 'Enter') select(e.id); } },
        el('td', { class: 'sum', text: e.summary }), el('td', {}, badge(e)), el('td', { class: 'num', text: fmtMs(e.durationMs) }), el('td', { class: 'time', text: fmtTime(e.createdAt) })));
    }
    const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Entry' }), el('th', { text: 'Status' }), el('th', { text: 'Time taken' }), el('th', { text: 'When (Lagos)' }))), tbody);
    const kids = [table];
    if (hasMore) kids.push(el('div', { class: 'more' }, el('button', { type: 'button', text: 'Load older', onclick: loadMore })));
    box.replaceChildren(...kids);
  }
  async function select(id) {
    state.selected = id;
    renderList(false);
    const box = $('detail');
    const e = await api('/entries/' + encodeURIComponent(id));
    const kids = [el('h2', { text: e.summary }), el('div', { class: 'meta', text: [e.type, e.status, fmtMs(e.durationMs), fmtTime(e.createdAt), e.firmId ? 'firm ' + e.firmId : null, e.userId ? 'user ' + e.userId : null].filter(Boolean).join(' · ') })];
    if (e.content && e.content.sql) { kids.push(el('h3', { text: 'SQL (values not recorded)' }), el('pre', { text: e.content.sql })); }
    if (e.content && e.content.stack) { kids.push(el('h3', { text: 'Stack' }), el('pre', { text: e.content.stack })); }
    kids.push(el('h3', { text: 'Details' }), el('pre', { text: JSON.stringify(e.content, null, 2) }));
    if (e.batchId && e.type !== 'QUERY') {
      const related = await api('/entries?batchId=' + encodeURIComponent(e.batchId) + '&limit=200');
      const others = related.entries.filter((r) => r.id !== e.id);
      kids.push(el('h3', { text: 'In the same ' + (e.type === 'JOB' ? 'job' : 'request') + ' (' + others.length + ')' }));
      if (!others.length) kids.push(el('p', { class: 'empty', text: 'Nothing else recorded.' }));
      else kids.push(el('table', {}, el('tbody', {}, ...others.map((r) => el('tr', { onclick: () => { state.type = r.type; select(r.id); } },
        el('td', { class: 'sum', text: r.type + '  ' + r.summary }), el('td', {}, badge(r)), el('td', { class: 'num', text: fmtMs(r.durationMs) }))))));
    }
    box.replaceChildren(...kids);
  }
  async function load() {
    try {
      state.mail = await api('/mail');
      if (state.type === 'MAIL') {
        if (!state.mail.enabled) state.type = 'REQUEST';
        else { renderTabs(); renderMailList(); return; }
      }
      const data = await api('/entries?type=' + state.type + '&limit=50');
      state.entries = data.entries; state.counts = data.counts;
      renderTabs(); renderList(data.entries.length === 50);
    } catch (err) { $('list').replaceChildren(el('p', { class: 'empty', text: 'Could not load: ' + err.message })); }
  }
  async function loadMore() {
    const last = state.entries[state.entries.length - 1];
    const data = await api('/entries?type=' + state.type + '&limit=50&before=' + last.id);
    state.entries = state.entries.concat(data.entries);
    renderList(data.entries.length === 50);
  }
  $('refresh').addEventListener('click', load);
  $('clear').addEventListener('click', async () => {
    const mail = state.type === 'MAIL';
    if (!confirm(mail ? 'Delete every email in the Mail tab?' : 'Delete every inspector entry?')) return;
    await api(mail ? '/mail' : '/entries', { method: 'DELETE' });
    state.selected = null; $('detail').replaceChildren(el('p', { class: 'empty', text: 'Cleared.' })); load();
  });
  setInterval(() => { if ($('live').checked && !document.hidden) load(); }, 3000);
  load();
})();`;
