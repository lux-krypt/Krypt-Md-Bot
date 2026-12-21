// Lux Krypt Md — admin panel logic
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let commands = [], users = [];

const TAB_TITLES = {
  overview: ['Overview', 'Live bot state and controls'],
  commands: ['Commands', 'Registry, aliases and enable/disable'],
  users: ['Users', 'Stored user preferences and flags'],
  features: ['Features', 'Global feature defaults'],
  settings: ['Settings', 'Bot branding and owner configuration'],
  logs: ['Logs', 'Live bot output'],
};

// Real auth probe against a GATED endpoint — the old probe hit the public
// /api/status, which always succeeded and showed the admin UI unauthenticated.
async function tryAuth() {
  try { await lk.api('/api/admin/settings'); return true; } catch { return false; }
}

// confirm modal
let modalResolve = null;
function confirmModal(title, msg, okLabel = 'Confirm') {
  $('#modalTitle').textContent = title;
  $('#modalMsg').textContent = msg;
  $('#modalOk').textContent = okLabel;
  $('#modal').classList.add('show');
  return new Promise(res => { modalResolve = res; });
}
$('#modalOk').onclick = () => { $('#modal').classList.remove('show'); modalResolve && modalResolve(true); };
$('#modalCancel').onclick = () => { $('#modal').classList.remove('show'); modalResolve && modalResolve(false); };
$('#modal').onclick = e => { if (e.target === $('#modal')) { $('#modal').classList.remove('show'); modalResolve && modalResolve(false); } };

$('#loginBtn').onclick = doLogin;
$('#pw').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
$('#sessSearch') && $('#sessSearch').addEventListener('input', () => { try { renderUserSessions(); } catch {} });
async function doLogin() {
  $('#loginErr').textContent = '';
  try {
    const j = await lk.api('/api/login', { method: 'POST', body: { token: $('#pw').value } });
    // Keep the session id as a Bearer fallback: browsers that block third-party
    // cookies won't send lk_session cross-origin (e.g. Vercel page → bot API).
    if (j && j.session) { try { localStorage.setItem('lk_admin_token', j.session); } catch {} }
    $('#pw').value = '';
    showAdmin();
  } catch (e) { $('#loginErr').textContent = e.message; }
}
$('#logoutBtn').onclick = async () => { try { localStorage.removeItem('lk_admin_token'); await lk.api('/api/logout', { method: 'POST' }); } catch {} location.reload(); };

async function showAdmin() {
  $('#loginView').style.display = 'none';
  $('#adminView').style.display = '';
  loadAll();
}

// sidebar tabs
function activateTab(name) {
  $$('#tabs .nav-item').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
  $$('.tabpane').forEach(p => p.classList.remove('active'));
  $('#tab-' + name).classList.add('active');
  const [t, s] = TAB_TITLES[name] || [name, ''];
  $('#headTitle').textContent = t;
  $('#headKicker').textContent = s.toUpperCase();
  if (name === 'logs') { const b = $('#logbox'); if (b) b.scrollTop = b.scrollHeight; }
}
$$('#tabs .nav-item[data-tab]').forEach(b => b.onclick = () => activateTab(b.dataset.tab));

// ── overview ──────────────────────────────────────────────
const STAT_ICONS = {
  Uptime: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
  Messages: '<svg class="icon" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 8.6 8.6 0 0 1-3.9-.9L3 21l2-5.4a8.4 8.4 0 1 1 16-4.1z"/></svg>',
  Users: '<svg class="icon" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4a3.5 3.5 0 0 1 0 7"/></svg>',
  'Active users': '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>',
  Commands: '<svg class="icon" viewBox="0 0 24 24"><polyline points="8 6 3 12 8 18"/><polyline points="16 6 21 12 16 18"/></svg>',
  Disabled: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="5.7" y1="5.7" x2="18.3" y2="18.3"/></svg>',
  'Recent errors': '<svg class="icon" viewBox="0 0 24 24"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  'Memory free': '<svg class="icon" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/></svg>',
};
async function loadStats() {
  try {
    const s = await lk.api('/api/stats');
    const tiles = [
      ['Uptime', lk.fmtUptime(s.botUptimeSec)],
      ['Messages', s.messages.toLocaleString()],
      ['Users', s.users],
      ['Active users', s.activeUsers],
      ['Commands', s.commandTotal],
      ['Disabled', s.disabledCommands],
      ['Recent errors', s.recentErrors],
      ['Memory free', s.memory.freeGB + 'G'],
    ];
    $('#ovRow').innerHTML = tiles.map(([l, v]) =>
      `<div class="stat-tile">${STAT_ICONS[l] || ''}<div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
    $('#ovSession').innerHTML =
      lk.statusChip(s.status) +
      `<div class="kv"><span class="k">Saved sessions</span><span class="v">${s.savedSessions}</span></div>
       <div class="kv"><span class="k">Warnings</span><span class="v">${s.warnings}</span></div>
       <div class="kv"><span class="k">Banned users</span><span class="v">${s.bannedUsers}</span></div>
       <div class="kv"><span class="k">Runtime</span><span class="v">Node ${s.node}</span></div>`;
    const chip = $('#liveChip');
    const connected = s.status === 'connected';
    chip.classList.toggle('ok', connected);
    $('#liveChipText').textContent = connected ? 'Bot connected' : ('Bot ' + s.status);
  } catch (e) { lk.toast(e.message); }
}
async function loadErrors() {
  try {
    const j = await lk.api('/api/errors');
    $('#ovErrors').textContent = j.errors || 'No errors in the recent log window.';
  } catch { $('#ovErrors').textContent = '—'; }
}
$$('[data-power]').forEach(b => b.onclick = async () => {
  const action = b.dataset.power;
  const ok = await confirmModal(
    action === 'stop' ? 'Stop the bot?' : (action === 'restart' ? 'Restart the bot?' : 'Start the bot?'),
    'The bot process will be ' + action + 'ed. The WhatsApp session and credentials are never modified.',
    action.charAt(0).toUpperCase() + action.slice(1)
  );
  if (!ok) return;
  b.disabled = true; $('#powerNote').textContent = 'Working…';
  try {
    const j = await lk.api('/api/power', { method: 'POST', body: { action } });
    $('#powerNote').textContent = j.note || ('OK — ' + action);
    setTimeout(loadStats, 4000);
  } catch (e) { $('#powerNote').textContent = e.message; }
  b.disabled = false;
});

// ── commands ──────────────────────────────────────────────
async function loadCommands() {
  try {
    const j = await lk.api('/api/commands');
    commands = j.commands;
    renderCommands();
  } catch (e) { lk.toast(e.message); }
}
function renderCommands() {
  const q = ($('#cmdSearch').value || '').toLowerCase().replace(/^\./, '');
  const list = commands.filter(c => !q || c.name.includes(q) || (c.alias || '').includes(q) || (c.description || '').toLowerCase().includes(q));
  $('#cmdCount').textContent = list.length + ' / ' + commands.length;
  $('#cmdTable').innerHTML = `<table><thead><tr><th>Command</th><th>Category</th><th>Alias</th><th>Description</th><th>Enabled</th><th></th></tr></thead><tbody>` +
    list.map(c => `<tr data-name="${c.name}">
      <td class="mono" style="font-weight:600">.${c.name}</td>
      <td class="muted" style="font-size:.78rem">${c.category}</td>
      <td><input type="text" class="cell-in alias-in" value="${c.alias || ''}" placeholder="—"></td>
      <td><input type="text" class="cell-in wide desc-in" value="${(c.description || '').replace(/"/g, '&quot;')}" placeholder="registry default"></td>
      <td><span class="toggle${c.disabled ? '' : ' on'}" data-t></span></td>
      <td><button class="abtn small save-cmd">Save</button></td>
    </tr>`).join('') + '</tbody></table>';
  $$('#cmdTable .toggle').forEach(t => t.onclick = () => t.classList.toggle('on'));
  $$('#cmdTable .save-cmd').forEach(btn => btn.onclick = async () => {
    const tr = btn.closest('tr');
    const name = tr.dataset.name;
    const enabled = tr.querySelector('.toggle').classList.contains('on');
    const alias = tr.querySelector('.alias-in').value.trim().toLowerCase();
    const description = tr.querySelector('.desc-in').value.trim();
    btn.disabled = true;
    try {
      await lk.api('/api/admin/commands', { method: 'POST', body: { disabled: commands.filter(x => x.disabled && x.name !== name).map(x => x.name).concat(enabled ? [] : [name]) } });
      await lk.api('/api/admin/commands/override', { method: 'POST', body: { name, alias, description: description || undefined } });
      lk.toast('Saved .' + name);
      const c = commands.find(x => x.name === name);
      if (c) { c.disabled = !enabled; c.alias = alias || null; if (description) c.description = description; }
    } catch (e) { lk.toast(e.message); }
    btn.disabled = false;
  });
}
$('#cmdSearch').oninput = renderCommands;

// ── users ─────────────────────────────────────────────────
async function loadUsers() {
  try {
    const j = await lk.api('/api/users');
    users = j.users;
    $('#userTable').innerHTML = users.length ? `<table><thead><tr><th>User</th><th>Preferences</th><th>Flags</th><th></th></tr></thead><tbody>` +
      users.map(u => `<tr>
        <td class="mono" style="font-size:.8rem">${u.jid.split('@')[0].split(':')[0]}</td>
        <td class="mono muted" style="font-size:.75rem">${Object.entries(u.prefs).map(([k, v]) => k + '=' + v).join(' · ') || '<span class="faint">defaults</span>'}</td>
        <td>${u.premium ? '<span class="chip">premium</span>' : ''}${u.banned ? '<span class="chip bad">banned</span>' : ''}</td>
        <td><button class="abtn small reset-user" data-jid="${u.jid}">Reset prefs</button></td>
      </tr>`).join('') + '</tbody></table>' : '<div class="empty">No user preferences stored yet — users appear here once they use preference commands.</div>';
    $$('.reset-user').forEach(b => b.onclick = async () => {
      const ok = await confirmModal('Reset preferences?', 'All stored preferences for ' + b.dataset.jid.split('@')[0] + ' will be cleared (back to defaults).');
      if (!ok) return;
      try { await lk.api('/api/admin/users', { method: 'POST', body: { jid: b.dataset.jid, action: 'reset' } }); lk.toast('Preferences reset'); loadUsers(); }
      catch (e) { lk.toast(e.message); }
    });
  } catch (e) { lk.toast(e.message); }
}

// ── features ──────────────────────────────────────────────
const FEAT_LABELS = {autoread:'Auto-read', autotyping:'Auto-typing', antidelete:'Anti-delete', anticall:'Anti-call', autoreactstatus:'Auto-react', alwaysonline:'Always-online', antimedia:'Anti-media', autojoin:'Auto-join', autoupdate:'Auto-update', autoStatus:'Auto-status'};
async function loadFeatures() {
  try {
    const j = await lk.api('/api/features');
    $('#featList').innerHTML = Object.entries(j.features).map(([k, v]) =>
      `<div class="feature-row">
        <span class="fname">${FEAT_LABELS[k] || k}<span class="fkey">${k}</span></span>
        <span class="toggle${v ? ' on' : ''}" data-feat="${k}"></span>
      </div>`).join('');
    $$('#featList .toggle').forEach(t => t.onclick = async () => {
      const on = !t.classList.contains('on');
      try {
        await lk.api('/api/admin/features', { method: 'POST', body: { key: t.dataset.feat, value: on } });
        t.classList.toggle('on', on);
        lk.toast((FEAT_LABELS[t.dataset.feat] || t.dataset.feat) + ' → ' + (on ? 'ON' : 'OFF'));
      } catch (e) { lk.toast(e.message); }
    });
  } catch (e) { lk.toast(e.message); }
}

// ── settings ──────────────────────────────────────────────
async function loadSettings() {
  try {
    const j = await lk.api('/api/admin/settings');
    $('#setPrefix').value = j.prefix;
    $('#setOwner').value = j.botOwner;
    $('#setPack').value = j.botPackname;
  } catch (e) { lk.toast(e.message); }
  try {
    const j = await lk.api('/api/settings');
    // owner numbers are shown masked: last 4 digits only
    $('#setOwners').value = (j.ownerNumbers || []).map(n => '****' + String(n).slice(-4)).join('\n') || '';
    $('#setOwners').dataset.masked = '1';
  } catch {}
}
$('#setOwners').addEventListener('focus', function () {
  if (this.dataset.masked) { this.value = ''; delete this.dataset.masked; lk.toast('Masked — type full numbers, one per line'); }
});
$('#saveSettings').onclick = async () => {
  try {
    await lk.api('/api/admin/settings', { method: 'POST', body: { prefix: $('#setPrefix').value, botOwner: $('#setOwner').value, botPackname: $('#setPack').value } });
    lk.toast('Saved — bot restarting');
  } catch (e) { lk.toast(e.message); }
};
$('#saveOwners').onclick = async () => {
  const numbers = $('#setOwners').value.split('\n').map(s => s.replace(/\D/g, '')).filter(Boolean);
  if ($('#setOwners').dataset.masked) return lk.toast('Type the full numbers first');
  const ok = await confirmModal('Save owner numbers?', numbers.length + ' number(s) will be written to the server-side owner config.');
  if (!ok) return;
  try { await lk.api('/api/settings', { method: 'POST', body: { ownerNumbers: numbers } }); lk.toast('Owners saved'); }
  catch (e) { lk.toast(e.message); }
};

// ── logs (WebSocket) ──────────────────────────────────────
let ws = null;
function connectWs() {
  try {
    ws = new WebSocket(lkWsUrl() + '/ws');
    ws.onmessage = ev => {
      const j = JSON.parse(ev.data);
      if (j.type !== 'logs') return;
      const box = $('#logbox');
      box.textContent += j.logs;
      if (box.textContent.length > 300000) box.textContent = box.textContent.slice(-200000);
      if ($('#autoscroll').checked) box.scrollTop = box.scrollHeight;
    };
    ws.onclose = () => setTimeout(connectWs, 3000);
  } catch {}
}
$('#clearLogView').onclick = () => { $('#logbox').textContent = ''; };

// ── paired user sessions (admin-only detail) ───────────────
function esc(s){ const d=document.createElement('div'); d.textContent=String(s??'—'); return d.innerHTML; }
let __lastSessions = [];
function fmtWhen(iso){ if(!iso) return '—'; try { return new Date(iso).toLocaleString(); } catch { return iso; } }
function renderUserSessions() {
  const q = ($('#sessSearch') ? $('#sessSearch').value : '').trim().toLowerCase();
  const sess = __lastSessions.filter(s => !q
    || String(s.connectedNumberFull||s.pairingNumberFull||'').includes(q)
    || String(s.profileName||'').toLowerCase().includes(q)
    || String(s.sessionId||'').toLowerCase().includes(q)
    || String(s.status||'').toLowerCase().includes(q));
  const connected = __lastSessions.filter(s => s.status === 'connected' && s.processAlive).length;
  $('#sessSummary').textContent = __lastSessions.length
    ? `${connected} connected · ${__lastSessions.length} total session${__lastSessions.length===1?'':'s'} · showing ${sess.length}`
    : '';
  const rows = sess.map(s => {
    const name = s.profileName || s.pairingNumberFull || '—';
    const num = s.connectedNumberFull || s.pairingNumberFull || '—';
    // Online = connected AND its bot process alive (the reliable signal we have).
    const online = s.status === 'connected' && s.processAlive;
    const status = online ? '<span class="ok">🟢 Connected</span>'
      : (s.status === 'connected' ? '<span class="faint">Connected (process down)</span>'
      : `<span class="faint">${esc(s.status || '—')}</span>`);
    const last = fmtWhen(s.connectedAt || s.startedAt || s.updatedAt);
    return `<tr><td>${esc(name)}</td><td>${esc(num)}</td><td>${esc(s.sessionId)}</td><td>${status}</td><td>${esc(last)}</td></tr>`;
  });
  $('#userSessionsTable').innerHTML = rows.length
    ? `<table><thead><tr><th>Profile</th><th>Number</th><th>Session ID</th><th>Status</th><th>Connected since / last active</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
    : (q ? 'No sessions match your search.' : 'No user sessions yet.');
}
async function loadUserSessions() {
  try {
    const j = await lk.api('/api/sessions');
    __lastSessions = j.sessions || [];
    renderUserSessions();
  } catch { $('#userSessionsTable').innerHTML = '—'; }
}

function loadAll() {
  loadStats(); loadErrors(); loadCommands(); loadUsers(); loadFeatures(); loadSettings(); loadUserSessions();
  if (!ws) connectWs();
  setInterval(() => { loadStats(); loadErrors(); loadUserSessions(); }, 8000);
}

tryAuth().then(ok => ok ? showAdmin() : ($('#loginErr').textContent = ''));
