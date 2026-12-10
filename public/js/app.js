// Lux Krypt Md — shared frontend helpers
function lkWsUrl() {
  const b = window.LK_API_BASE || '';
  if (b) return (b.replace(/^http/, 'ws').replace(/\/+$/, ''));
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
}
const lk = {
  async api(path, opts = {}) {
    // Bearer fallback for admin sessions when third-party cookies are blocked
    let bearer = null;
    try { bearer = (opts.admin !== false && typeof localStorage !== 'undefined') ? localStorage.getItem('lk_admin_token') : null; } catch {}
    const r = await fetch(API(path), {
      headers: { 'Content-Type': 'application/json', ...(bearer ? { 'Authorization': 'Bearer ' + bearer } : {}) },
      credentials: 'include',
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  },
  toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600);
  },
  fmtUptime(s) {
    if (!s) return '—';
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    return (d ? d + 'd ' : '') + (h || d ? h + 'h ' : '') + m + 'm';
  },
  statusChip(status) {
    const map = {
      connected: ['ok', 'Connected'],
      pairing: ['warn', 'Pairing — enter code on phone'],
      unpaired: ['bad', 'Not paired'],
      disconnected: ['warn', 'Reconnecting…'],
      stopped: ['bad', 'Stopped'],
      running: ['warn', 'Starting…'],
    };
    const [cls, label] = map[status] || ['bad', status || 'Unknown'];
    return `<span class="chip ${cls}"><span class="dot"></span>${label}</span>`;
  },
  icons: {
    bot: '<svg class="icon" viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 7V4M8 4h8"/><circle cx="9" cy="13" r="1.2"/><circle cx="15" cy="13" r="1.2"/></svg>',
    bolt: '<svg class="icon" viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>',
    shield: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6L12 3z"/></svg>',
    link: '<svg class="icon" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
    terminal: '<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>',
    users: '<svg class="icon" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c.6-3.4 2.8-5 5.5-5s4.9 1.6 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 15.3c2.3.3 4 1.7 4.5 4.7"/></svg>',
    gear: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/></svg>',
    chart: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    power: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3v8M6 6a9 9 0 1 0 12 0"/></svg>',
  },
};
