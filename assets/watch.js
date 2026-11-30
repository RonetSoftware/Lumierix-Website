// lumierix.net/watch: one bookmark for a Lumierix server's web player, at home and away.
//
// It remembers the servers added here (in this browser only), asks the Lumierix directory where
// each one is, and opens the first address that answers: the home name first
// (https://<server-id>.home.lumierix.net, which points at the server's home address, so video
// stays in the house), then the internet name (Remote Access). Nothing is sent anywhere else.

const DIRECTORY = 'https://directory.lumierix.net';
const STORE = 'lumierix.watch.servers';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const $ = id => document.getElementById(id);

function load() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) || '[]');
    return Array.isArray(list) ? list.filter(s => s && ID.test(s.id)) : [];
  } catch { return []; }
}
function save(list) { try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* private browsing */ } }

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'onclick') e.addEventListener('click', v);
    else if (v !== null && v !== undefined) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k);
  return e;
}

async function timed(url, ms, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } finally {
    clearTimeout(t);
  }
}

/** Does this address answer as this server? (its /api/ping lets lumierix.net read it) */
async function answers(base, id, ms) {
  if (!base) return false;
  try {
    const r = await timed(base + '/api/ping', ms);
    if (!r.ok) return false;
    const j = await r.json();
    return j && j.id === id;
  } catch { return false; }
}

/** Chrome asks before a web site reaches a home address; give the person time to answer. */
async function homeWait() {
  try {
    const p = await navigator.permissions.query({ name: 'local-network-access' });
    if (p.state === 'prompt') return 30000;
    if (p.state === 'denied') return 1;
  } catch { /* not a browser that asks */ }
  return 3000;
}

async function open(server, auto) {
  const status = $('status');
  status.textContent = `Looking for ${server.name || 'your server'}…`;
  let rec;
  try {
    const r = await timed(`${DIRECTORY}/v1/servers/${server.id}`, 8000);
    if (r.status === 404) {
      status.textContent = `The Lumierix directory doesn't know ${server.name || 'this server'}. Turn on the secure web player or Remote Access in its Settings › Remote Access.`;
      return draw();
    }
    rec = await r.json();
  } catch {
    status.textContent = "Can't reach the Lumierix directory right now. Check your connection and try again.";
    return draw();
  }
  remember({ id: server.id, name: rec.name || server.name });
  const home = rec.homeUrl, away = rec.url;
  if (home) status.textContent = `Trying ${rec.name} at home… (if the browser asks to reach devices on your local network, allow it)`;
  const awayCheck = away ? answers(away, server.id, 8000) : Promise.resolve(false);
  if (await answers(home, server.id, await homeWait())) return go(server.id, home);
  if (away) status.textContent = `Trying ${rec.name} away from home…`;
  if (await awayCheck) return go(server.id, away);
  status.textContent = '';
  status.append(...[`Can't reach ${rec.name} from here. `,
    home ? 'At home, your router may be blocking names that point at home addresses ' +
      '("DNS rebinding protection"): allow lumierix.net in its settings. If the browser asked to reach ' +
      'devices on your local network and that was refused, allow it for lumierix.net in the site settings. ' : null,
    away ? null : 'Away from home the server needs Remote Access.'].filter(Boolean));
  draw([home && el('a', { href: home + '/' }, 'Open the home address'), away && el('a', { href: away + '/' }, 'Open the internet address')]);
  if (!auto) $('servers').scrollIntoView({ block: 'nearest' });
}

function go(id, base) {
  const list = load();
  const s = list.find(x => x.id === id);
  if (s) { s.used = Date.now(); save(list); }
  $('status').textContent = 'Opening…';
  location.href = base + '/';
}

function remember(server) {
  const list = load();
  const i = list.findIndex(x => x.id === server.id);
  if (i >= 0) list[i] = { ...list[i], ...Object.fromEntries(Object.entries(server).filter(([, v]) => v)) };
  else list.push({ ...server, added: Date.now() });
  save(list);
}

function draw(links = []) {
  const list = load().sort((a, b) => (b.used || 0) - (a.used || 0));
  const box = $('servers');
  box.replaceChildren();
  if (links.filter(Boolean).length) box.append(el('p', { class: 'watch-links' }, ...links.filter(Boolean).flatMap((a, i) => i ? [' · ', a] : [a])));
  for (const s of list) {
    box.append(el('div', { class: 'watch-server' },
      el('button', { type: 'button', class: 'watch-open', onclick: () => open(s, false) }, s.name || 'Lumierix server'),
      el('button', { type: 'button', class: 'watch-remove', 'aria-label': `Remove ${s.name || 'this server'}`,
                     onclick: () => { save(load().filter(x => x.id !== s.id)); draw(); } }, 'Remove')));
  }
  $('help').hidden = list.length > 0;
  if (!list.length) $('status').textContent = 'No servers added in this browser yet.';
}

/** Names come from the directory: fill in any that are missing or have changed. */
async function refreshNames() {
  let changed = false;
  await Promise.all(load().map(async s => {
    try {
      const r = await timed(`${DIRECTORY}/v1/servers/${s.id}`, 6000);
      if (!r.ok) return;
      const rec = await r.json();
      if (rec.name && rec.name !== s.name) { remember({ id: s.id, name: rec.name }); changed = true; }
    } catch { /* offline: keep what we have */ }
  }));
  if (changed) {
    const status = $('status').textContent;
    draw();
    if (status) $('status').textContent = status;
  }
}

function start() {
  const m = location.hash.match(/^#add=([0-9a-fA-F-]{36})$/);
  if (m && ID.test(m[1].toLowerCase())) remember({ id: m[1].toLowerCase() });
  if (location.hash) history.replaceState(null, '', location.pathname);
  const list = load().sort((a, b) => (b.used || 0) - (a.used || 0));
  draw();
  refreshNames();
  if (list.length === 1 || (m && list.length)) {
    open(m ? list.find(s => s.id === m[1].toLowerCase()) : list[0], true);
  } else if (list.length > 1) {
    $('status').textContent = 'Which server?';
  }
}

start();
window.addEventListener("hashchange", () => { if (location.hash.startsWith("#add=")) start(); });
