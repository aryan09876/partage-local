'use strict';
/* Partage local — client. Envoi en morceaux parallèles (XHR + File.slice), reprise, temps réel via SSE. */

const CONC_CHUNKS = 4;   // morceaux simultanés par fichier
const CONC_FILES = 3;    // fichiers simultanés
const MAX_RETRY = 6;

const $ = (s) => document.querySelector(s);
const enc = encodeURIComponent;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* stockage indisponible */ } },
};

const TAB = Math.random().toString(36).slice(2, 10);
let user = store.get('user') || '';
let me = '';
let cwd = readHash();
let entries = [];
let prevNames = null;
let sortKey = store.get('sortKey') || 'name';
let sortDir = Number(store.get('sortDir')) || 1;
let filter = '';
let tags = {}; // étiquettes partagées : { "f:chemin": [...], "n:CODE": [...] }
const tagsOf = (key) => tags[key] || [];

// ---------- format ----------
function fmtSize(b) {
  if (!Number.isFinite(b)) return '—';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i === 0 ? 0 : b < 10 ? 2 : 1).replace('.', ',')} ${u[i]}`;
}
const fmtSpeed = (bps) => `${fmtSize(bps)}/s`;
function fmtEta(s) {
  if (!Number.isFinite(s) || s < 0) return '—';
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min ${String(r).padStart(2, '0')}`;
}
const dtf = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const tf = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' });
function fmtDate(ms) {
  const d = Date.now() - ms;
  if (d < 60e3) return "à l'instant";
  if (d < 3600e3) return `il y a ${Math.floor(d / 60e3)} min`;
  return dtf.format(ms);
}

// ---------- icônes ----------
const I = {
  photo: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-9 8"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  dir: '<svg viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M9 5v14M15 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V4m0 0-4 4m4-4 4 4M6 12v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h5"/></svg>',
  qr: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/></svg>',
  tag: '<svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.2 3.9M6.6 6.9C4 8.6 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.7 0 3.2-.4 4.5-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  filter: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  sun: '<path d="M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4"/><circle cx="12" cy="12" r="4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
};
const EXT = {
  img: 'jpg jpeg png gif webp avif svg bmp heic ico tif tiff raw',
  vid: 'mp4 mkv webm mov avi m4v wmv flv ts',
  aud: 'mp3 wav ogg flac m4a opus aac wma',
  arc: 'zip rar 7z tar gz tgz bz2 xz zst iso dmg deb rpm apk',
  doc: 'pdf doc docx odt rtf txt md xls xlsx ods csv ppt pptx odp epub',
  code: 'js ts py sh json yml yaml xml html css c h cpp go rs java php sql ini conf toml log',
};
const EXTMAP = {};
for (const [k, v] of Object.entries(EXT)) for (const e of v.split(' ')) EXTMAP[e] = k;
const extOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };

// ---------- API ----------
function hdrs(extra) {
  const h = { 'x-tab': TAB, ...extra };
  if (user) h['x-user'] = enc(user);
  return h;
}
async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: hdrs(body ? { 'content-type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await r.json(); } catch { /* corps vide */ }
  if (r.status === 401) toLogin();
  if (!r.ok) {
    const e = new Error(data.error || `Erreur ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
let leaving = false;
function toLogin() {
  if (leaving) return;
  leaving = true;
  const next = location.pathname + location.hash;
  location.href = `/login${next !== '/' ? `?next=${enc(next)}` : ''}`;
}
const fileUrl = (rel, inline) => `/f/${rel.split('/').map(enc).join('/')}${inline ? '?inline' : ''}${user ? `${inline ? '&' : '?'}u=${enc(user)}` : ''}`;
const join = (a, b) => (a ? `${a}/${b}` : b);

// ---------- toasts / dialogue ----------
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3200);
}

function ask({ title, text = '', value = null, ok = 'OK', danger = false, type = 'text' }) {
  const dlg = $('#dlg');
  $('#dlgTitle').textContent = title;
  $('#dlgText').textContent = text;
  $('#dlgText').hidden = !text;
  const input = $('#dlgInput');
  input.hidden = value === null;
  input.type = type;
  input.value = value ?? '';
  const okBtn = $('#dlgOk');
  okBtn.textContent = ok;
  okBtn.className = `btn ${danger ? 'danger' : 'primary'}`;
  return new Promise((resolve) => {
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return resolve(null);
      resolve(value === null ? true : (type === 'password' ? input.value : input.value.trim()) || null);
    };
    dlg.returnValue = '';
    dlg.showModal();
    if (value !== null) {
      input.focus();
      if (type === 'password') return;
      const dot = input.value.lastIndexOf('.');
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    }
  });
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* contexte non sécurisé (http) */ }
  const ta = document.createElement('textarea');
  ta.value = t;
  ta.style.cssText = 'position:fixed;opacity:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignoré */ }
  ta.remove();
  return ok;
}

// ---------- navigation & liste ----------
function readHash() {
  try { return decodeURIComponent(location.hash.slice(1)).replace(/^\/+|\/+$/g, ''); } catch { return ''; }
}
window.addEventListener('hashchange', () => {
  const h = readHash();
  if (h !== cwd) { cwd = h; prevNames = null; selected.clear(); load(); }
});
function go(dir) {
  cwd = dir;
  prevNames = null;
  selected.clear();
  $('#search').value = filter = '';
  location.hash = dir ? enc(dir).replace(/%2F/g, '/') : '';
  load();
}

let loadSeq = 0;
async function load() {
  const seq = ++loadSeq;
  try {
    const r = await api('GET', `/api/list?path=${enc(cwd)}`);
    if (seq !== loadSeq) return;
    entries = r.entries;
    renderCrumbs();
    renderList();
  } catch (e) {
    if (e.status === 404 && cwd) { toast('Ce dossier n\'existe plus', 'err'); go(''); return; }
    toast(`Impossible de lister : ${e.message}`, 'err');
  }
}
let reloadTimer = null;
const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 150); };

function renderCrumbs() {
  const parts = cwd ? cwd.split('/') : [];
  let html = '<button data-go="">Racine</button>';
  let acc = '';
  for (const p of parts) {
    acc = join(acc, p);
    html += `<span class="sep">/</span><button data-go="${esc(acc)}" title="${esc(p)}">${esc(p)}</button>`;
  }
  $('#crumbs').innerHTML = html;
  $('#overlayDir').textContent = cwd ? `/${cwd}` : 'Racine';
}

// types de fichiers affichables dans la visionneuse
const TEXT_EXT = new Set('txt md log csv json xml yml yaml ini conf toml js ts py sh c h cpp go rs java php sql html css srt'.split(' '));
function kindOf(name) {
  const x = extOf(name);
  if (/^(jpe?g|png|gif|webp|avif|bmp|svg|ico)$/.test(x)) return 'image';
  if (/^(mp4|webm|mov|m4v|mkv)$/.test(x)) return 'video';
  if (/^(mp3|wav|ogg|flac|m4a|opus|aac)$/.test(x)) return 'audio';
  if (x === 'pdf') return 'pdf';
  if (TEXT_EXT.has(x)) return 'text';
  return null;
}
const thumbUrl = (rel) => `/f/${rel.split('/').map(enc).join('/')}?inline&thumb`;
const zipUrl = (rel) => `/zip?path=${enc(rel)}${user ? `&u=${enc(user)}` : ''}`;

let view = store.get('view') === 'grid' ? 'grid' : 'list';
let visible = [];
const selected = new Set();
let lastSelIdx = -1;

function iconHtml(e, rel, big) {
  if (e.dir) return `<span class="ico dir">${I.dir}</span>`;
  const k = kindOf(e.name);
  const x = extOf(e.name);
  if (k === 'image' && e.size < 40 * 1048576) {
    return `<span class="ico thumb ${EXTMAP[x] || ''}" data-ext="${esc(x.slice(0, 4))}"><img loading="lazy" decoding="async" src="${esc(thumbUrl(rel))}" alt=""></span>`;
  }
  if (big && k === 'video') {
    return `<span class="ico thumb vid" data-ext="${esc(x.slice(0, 4))}"><video muted playsinline preload="metadata" src="${esc(thumbUrl(rel))}#t=0.5"></video><i class="play">${I.play}</i></span>`;
  }
  return `<span class="ico ${EXTMAP[x] || ''}">${esc(x.slice(0, 4) || '—')}</span>`;
}

function renderList() {
  const f = filter.toLowerCase();
  const kinds = fileFilter ? fileFilter.values('k') : [];
  const wanted = fileFilter ? fileFilter.values('t') : [];
  visible = entries.filter((e) => {
    const et = tagsOf(`f:${join(cwd, e.name)}`);
    if (f && !e.name.toLowerCase().includes(f) && !et.some((x) => x.toLowerCase().includes(f))) return false;
    if (kinds.length && !kinds.includes(fileKind(e))) return false;
    if (wanted.length && !wanted.some((x) => et.includes(x))) return false;
    return true;
  });
  visible.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    let c = 0;
    if (sortKey === 'size') c = a.size - b.size;
    else if (sortKey === 'mtime') c = a.mtime - b.mtime;
    if (!c) c = a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
    return c * sortDir;
  });
  for (const b of document.querySelectorAll('#listHead button')) {
    b.classList.toggle('on', b.dataset.sort === sortKey);
    b.classList.toggle('desc', sortDir < 0);
  }
  // la sélection ne garde que ce qui existe encore
  const names = new Set(entries.map((e) => join(cwd, e.name)));
  for (const r of [...selected]) if (!names.has(r)) selected.delete(r);

  const grid = view === 'grid';
  $('#filesGroup').classList.toggle('grid', grid);
  for (const b of document.querySelectorAll('.view-seg button')) {
    b.classList.toggle('on', b.dataset.view === view);
    b.setAttribute('aria-checked', String(b.dataset.view === view));
  }
  const html = visible.map((e, i) => {
    const rel = join(cwd, e.name);
    const isNew = prevNames && !prevNames.has(e.name);
    const sel = selected.has(rel);
    const k = !e.dir && kindOf(e.name);
    const meta = e.dir ? 'Dossier' : `${fmtSize(e.size)} · ${fmtDate(e.mtime)}`;
    const href = e.dir ? `#${enc(rel)}` : k ? fileUrl(rel, true) : fileUrl(rel);
    const nameEl = `<a class="name" href="${esc(href)}"${!e.dir && !k ? ' download' : ''} data-open="${i}">${esc(e.name)}</a>`;
    const ck = `<label class="ck" title="Sélectionner"><input type="checkbox" data-sel="${i}"${sel ? ' checked' : ''} aria-label="Sélectionner ${esc(e.name)}"><span></span></label>`;
    const cls = `${grid ? 'tile' : 'row'}${sel ? ' sel' : ''}${isNew ? ' flash' : ''}`;
    if (grid) {
      return `<li class="${cls}" data-i="${i}">${ck}
        <button class="ib more" data-act="more" title="Actions" aria-label="Actions">${I.more}</button>
        <div class="tile-media" data-open="${i}">${iconHtml(e, rel, true)}</div>
        ${nameEl}<span class="meta-m">${meta}</span></li>`;
    }
    const dl = e.dir
      ? `<button class="ib" data-act="zip" title="Télécharger en ZIP" aria-label="Télécharger en ZIP">${I.dl}</button>`
      : `<a class="ib" href="${esc(fileUrl(rel))}" download title="Télécharger" aria-label="Télécharger">${I.dl}</a>`;
    return `<li class="${cls}" data-i="${i}">${ck}
      <div class="nm">${iconHtml(e, rel, false)}<div class="name-wrap">${nameEl}<span class="meta-m">${meta}</span>${tagLine(tagsOf(`f:${rel}`))}</div></div>
      <span class="size">${e.dir ? '—' : fmtSize(e.size)}</span>
      <span class="date" title="${esc(dtf.format(e.mtime))}">${fmtDate(e.mtime)}</span>
      <span class="racts">${dl}
        <button class="ib opt" data-act="share" title="Partager un lien public" aria-label="Partager">${I.share}</button>
        <button class="ib" data-act="more" title="Plus d'actions" aria-label="Plus d'actions">${I.more}</button>
      </span>
    </li>`;
  }).join('');
  $('#list').innerHTML = html;
  prevNames = new Set(entries.map((e) => e.name));
  const empty = $('#empty');
  empty.hidden = visible.length > 0;
  empty.textContent = entries.length ? 'Aucun élément ne correspond à la recherche ou au filtre.' : 'Ce dossier est vide. Déposez ou collez des fichiers ici pour commencer.';
  const nd = entries.filter((e) => e.dir).length;
  const total = entries.reduce((s, e) => s + e.size, 0);
  $('#listFoot').textContent = `${nd} dossier${nd > 1 ? 's' : ''} · ${entries.length - nd} fichier${entries.length - nd > 1 ? 's' : ''} · ${fmtSize(total)}`;
  if (visible.length !== entries.length) $('#listFoot').textContent = `${visible.length} élément${visible.length > 1 ? 's' : ''} affiché${visible.length > 1 ? 's' : ''} sur ${entries.length}`;
  renderSelection();
}

// vignette illisible → on revient à l'icône de type
$('#list').addEventListener('error', (e) => {
  const m = e.target;
  if (m.tagName !== 'IMG' && m.tagName !== 'VIDEO') return;
  const box = m.closest('.ico');
  if (!box) return;
  box.classList.remove('thumb');
  box.textContent = box.dataset.ext || '—';
}, true);

$('#crumbs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});
$('#listHead').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sort]');
  if (!b) return;
  if (sortKey === b.dataset.sort) sortDir = -sortDir;
  else { sortKey = b.dataset.sort; sortDir = sortKey === 'name' ? 1 : -1; }
  store.set('sortKey', sortKey);
  store.set('sortDir', sortDir);
  renderList();
});
$('#search').addEventListener('input', (e) => { filter = e.target.value; renderList(); });
for (const b of document.querySelectorAll('.view-seg button')) {
  b.addEventListener('click', () => { view = b.dataset.view; store.set('view', view); renderList(); });
}

// ---------- sélection multiple ----------
function setSel(i, on) {
  const e = visible[i];
  if (!e) return;
  const rel = join(cwd, e.name);
  if (on) selected.add(rel); else selected.delete(rel);
}
function renderSelection() {
  for (const li of $('#list').children) {
    const e = visible[li.dataset.i];
    const on = !!e && selected.has(join(cwd, e.name));
    li.classList.toggle('sel', on);
    const cb = li.querySelector('input[data-sel]');
    if (cb) cb.checked = on;
  }
  const n = selected.size;
  const all = $('#selAll');
  all.checked = n > 0 && visible.length > 0 && visible.every((e) => selected.has(join(cwd, e.name)));
  all.indeterminate = n > 0 && !all.checked;
  document.body.classList.toggle('selecting', n > 0);
  $('#selbar').hidden = n === 0;
  if (!n) return;
  const items = selectedEntries();
  const files = items.filter((e) => !e.dir);
  const size = files.reduce((s, e) => s + e.size, 0);
  $('#selTxt').textContent = `${n} sélectionné${n > 1 ? 's' : ''}${files.length ? ` · ${fmtSize(size)}` : ''}`;
  $('#selShare').hidden = n === 0;
  $('#selDrive').hidden = n === 0 || !driveState?.connected;
  $('#selDl').querySelector('span').textContent = n === 1 && !items[0]?.dir ? 'Télécharger' : 'Télécharger (ZIP)';
  $('#selPhotos').hidden = !canSaveGallery || !items.length || !items.every((e) => !e.dir && isGallery(e.name));
}
const selectedEntries = () => entries.filter((e) => selected.has(join(cwd, e.name)));
function clearSelection() { selected.clear(); lastSelIdx = -1; renderSelection(); }

$('#selAll').addEventListener('change', (e) => {
  if (e.target.checked) visible.forEach((_, i) => setSel(i, true));
  else selected.clear();
  renderSelection();
});
$('#selClear').addEventListener('click', clearSelection);
$('#selDl').addEventListener('click', () => {
  const items = selectedEntries();
  if (items.length === 1 && !items[0].dir) clickLink(fileUrl(join(cwd, items[0].name)));
  else downloadZip(items.map((e) => join(cwd, e.name)));
});
$('#selPhotos').addEventListener('click', () => saveToGallery(selectedEntries().map((e) => ({ ...e, rel: join(cwd, e.name) }))));
$('#selDrive').addEventListener('click', () => { sendToDrive(selectedEntries().map((e) => join(cwd, e.name))); clearSelection(); });
$('#selShare').addEventListener('click', () => {
  const items = selectedEntries();
  if (items.length) openShare(items.map((e) => join(cwd, e.name)));
});
$('#selDel').addEventListener('click', () => deleteItems(selectedEntries().map((e) => join(cwd, e.name))));

// ---------- enregistrer dans la galerie du téléphone ----------
// un téléchargement du navigateur va dans « Fichiers » (iPhone) : pour la galerie, il faut la feuille de partage
// du système, qui propose « Enregistrer l'image » / « Enregistrer la vidéo » (Android : « Galerie », « Photos »…)
const GALLERY_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm' };
const isGallery = (name) => !!GALLERY_MIME[extOf(name)];
const canSaveGallery = (() => {
  try { return !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'p.jpg', { type: 'image/jpeg' })] }); } catch { return false; }
})();
const GALLERY_MAX = 1536 << 20; // tout passe par la mémoire du téléphone
async function saveToGallery(list) {
  const items = list.filter((e) => !e.dir && isGallery(e.name));
  if (!items.length) return toast('Seules les photos et vidéos vont dans la galerie', 'err');
  const total = items.reduce((s, e) => s + (e.size || 0), 0);
  if (total > GALLERY_MAX) return toast(`Trop lourd pour la galerie en une fois (${fmtSize(total)}) : sélectionnez moins d'éléments`, 'err');
  toast(items.length > 1 ? `Préparation de ${items.length} éléments (${fmtSize(total)})…` : `Préparation de « ${items[0].name} »…`);
  let files;
  try {
    files = await Promise.all(items.map(async (e) => {
      const r = await fetch(fileUrl(e.rel, true), { headers: hdrs() });
      if (!r.ok) throw new Error(`« ${e.name} » introuvable`);
      return new File([await r.blob()], e.name, { type: GALLERY_MIME[extOf(e.name)] });
    }));
  } catch (err) { return toast(err.message || 'Téléchargement impossible', 'err'); }
  const share = () => navigator.share({ files });
  try {
    await share();
  } catch (err) {
    if (err.name === 'AbortError') return; // fenêtre fermée sans choisir
    if (err.name !== 'NotAllowedError') return toast(`Enregistrement impossible : ${err.message}`, 'err');
    // le téléchargement a pris trop longtemps : le téléphone demande un nouveau toucher
    const ok = await ask({ title: items.length > 1 ? `${items.length} éléments prêts` : 'Prêt à enregistrer', text: `Touchez « Enregistrer », puis choisissez « Enregistrer ${items.length > 1 ? `${items.length} éléments` : items[0].name.match(/\.(mp4|mov|m4v|webm)$/i) ? 'la vidéo' : 'l\'image'} ».`, ok: 'Enregistrer' });
    if (ok) await share().catch((e2) => { if (e2.name !== 'AbortError') toast(`Enregistrement impossible : ${e2.message}`, 'err'); });
  }
}

// ---------- actions ----------
function clickLink(href) {
  const a = document.createElement('a');
  a.href = href;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}
function downloadZip(rels, name) {
  if (!rels.length) return;
  if (rels.length === 1) { clickLink(zipUrl(rels[0])); toast('Préparation du ZIP…'); return; }
  // sélection multiple : POST dans une iframe cachée (pas de navigation, pas de limite d'URL)
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = `/zip${user ? `?u=${enc(user)}` : ''}`;
  form.target = 'dlFrame';
  form.hidden = true;
  for (const r of rels) {
    const i = document.createElement('input');
    i.name = 'p'; i.value = r;
    form.append(i);
  }
  const n = document.createElement('input');
  n.name = 'name';
  n.value = name || `${cwd ? cwd.split('/').pop() : 'Partage'} (${rels.length} éléments)`;
  form.append(n);
  document.body.append(form);
  form.submit();
  form.remove();
  toast(`ZIP de ${rels.length} éléments en cours de téléchargement`);
}

async function deleteItems(rels) {
  if (!rels.length) return;
  const one = rels.length === 1;
  const name = rels[0].split('/').pop();
  const ok = await ask({
    title: one ? `Supprimer « ${name} » ?` : `Supprimer ${rels.length} éléments ?`,
    text: `La suppression est définitive sur le serveur. Les liens publics vers ces éléments seront aussi désactivés.${driveState?.connected ? ' Les copies déjà envoyées sur Google Drive sont conservées : Partage ne supprime jamais rien sur le Drive.' : ''}`,
    ok: 'Supprimer', danger: true,
  });
  if (!ok) return;
  try {
    const r = await api('POST', '/api/delete', { paths: rels });
    for (const x of rels) selected.delete(x);
    renderSelection();
    toast(r.deleted > 1 ? `${r.deleted} éléments supprimés` : 'Supprimé', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

async function renameItem(rel) {
  const name = rel.split('/').pop();
  const nn = await ask({ title: 'Renommer', value: name, ok: 'Renommer' });
  if (!nn || nn === name) return;
  if (/[/\\]/.test(nn)) { toast('Le nom ne peut pas contenir / ou \\', 'err'); return; }
  try {
    await api('POST', '/api/rename', { from: rel, to: join(rel.split('/').slice(0, -1).join('/'), nn) });
    toast('Renommé', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

function openEntry(i, ev) {
  const e = visible[i];
  if (!e) return;
  const rel = join(cwd, e.name);
  if (e.dir) { ev?.preventDefault(); go(rel); return; }
  if (kindOf(e.name)) {
    if (ev && (ev.ctrlKey || ev.metaKey || ev.button === 1)) return; // nouvel onglet
    ev?.preventDefault();
    openViewer(e);
  }
  // sinon : le lien télécharge le fichier
}

function menuFor(e) {
  const rel = join(cwd, e.name);
  const items = [];
  if (e.dir) {
    items.push(['Ouvrir', I.dir, () => go(rel)]);
    items.push(['Télécharger en ZIP', I.dl, () => downloadZip([rel])]);
  } else {
    if (kindOf(e.name)) items.push(['Aperçu', I.eye, () => openViewer(e)]);
    if (canSaveGallery && isGallery(e.name)) items.push(['Enregistrer dans Photos', I.photo, () => saveToGallery([{ ...e, rel }])]);
    items.push(['Télécharger', I.dl, () => clickLink(fileUrl(rel))]);
  }
  items.push(['Partager un lien public…', I.share, () => openShare([rel])]);
  if (!e.dir) {
    items.push(['Copier le lien interne', I.link, async () => {
      const ok = await copyText(location.origin + fileUrl(rel).replace(/[?&]u=[^&]*/, ''));
      toast(ok ? 'Lien copié (mot de passe requis)' : 'Copie impossible', ok ? 'ok' : 'err');
    }]);
  }
  items.push(['Sélectionner', I.check, () => { selected.add(rel); renderSelection(); }]);
  items.push(['Étiquettes…', I.tag, () => openTags(`f:${rel}`, e.name)]);
  if (driveState?.connected) items.push(['Envoyer sur Google Drive', I.share, () => sendToDrive([rel])]);
  items.push('-');
  items.push(['Renommer…', I.edit, () => renameItem(rel)]);
  items.push(['Supprimer…', I.del, () => deleteItems([rel]), 'danger']);
  return items;
}

const menuEl = $('#menu');
let menuActions = [];
function openMenu(items, x, y) {
  menuActions = items.filter((it) => it !== '-');
  let k = 0;
  menuEl.innerHTML = items.map((it) => (it === '-' ? '<hr>'
    : `<button role="menuitem" data-mi="${k++}" class="${it[3] || ''}">${it[1]}<span>${esc(it[0])}</span></button>`)).join('');
  menuEl.hidden = false;
  const r = menuEl.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - r.width - 8);
  const top = y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height) : y;
  menuEl.style.left = `${Math.max(8, left)}px`;
  menuEl.style.top = `${top}px`;
  menuEl.querySelector('button')?.focus({ preventScroll: true });
}
function closeMenu() { menuEl.hidden = true; }
menuEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mi]');
  if (!b) return;
  closeMenu();
  menuActions[b.dataset.mi][2]();
});
document.addEventListener('pointerdown', (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu(); });
window.addEventListener('scroll', closeMenu, true);
window.addEventListener('resize', closeMenu);
menuEl.addEventListener('keydown', (e) => {
  const btns = [...menuEl.querySelectorAll('button')];
  const i = btns.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
});

$('#list').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  const i = Number(li.dataset.i);
  const cb = e.target.closest('input[data-sel]');
  if (cb) {
    if (e.shiftKey && lastSelIdx >= 0) {
      const [a, b] = [Math.min(lastSelIdx, i), Math.max(lastSelIdx, i)];
      for (let k = a; k <= b; k++) setSel(k, cb.checked);
    } else setSel(i, cb.checked);
    lastSelIdx = i;
    renderSelection();
    return;
  }
  if (e.target.closest('label.ck')) return;
  const btn = e.target.closest('[data-act]');
  if (btn) {
    const ent = visible[i];
    const rel = join(cwd, ent.name);
    if (btn.dataset.act === 'more') {
      const r = btn.getBoundingClientRect();
      openMenu(menuFor(ent), r.right - 220, r.bottom + 4);
    } else if (btn.dataset.act === 'share') openShare([rel]);
    else if (btn.dataset.act === 'zip') downloadZip([rel]);
    return;
  }
  if (e.target.closest('a.ib')) return; // téléchargement direct
  // en mode sélection, un clic sur la ligne coche/décoche
  if (selected.size && !e.target.closest('a.name')) {
    setSel(i, !selected.has(join(cwd, visible[i].name)));
    lastSelIdx = i;
    renderSelection();
    return;
  }
  const opener = e.target.closest('[data-open]') || (!e.target.closest('a') && li);
  if (opener) openEntry(i, e);
});
$('#list').addEventListener('contextmenu', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  e.preventDefault();
  openMenu(menuFor(visible[li.dataset.i]), e.clientX, e.clientY);
});

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (e.key === 'Escape') {
    if (!menuEl.hidden) { closeMenu(); return; }
    if (!$('#viewer').hidden) return;
    if (selected.size && !document.querySelector('dialog[open]')) clearSelection();
  }
  if (typing || document.querySelector('dialog[open]') || !$('#viewer').hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    visible.forEach((_, i) => setSel(i, true));
    renderSelection();
  }
  if ((e.key === 'Delete' || (e.metaKey && e.key === 'Backspace')) && selected.size) {
    deleteItems(selectedEntries().map((x) => join(cwd, x.name)));
  }
});

$('#mkdirBtn').addEventListener('click', async () => {
  const n = await ask({ title: 'Nouveau dossier', text: `Dans ${cwd ? `/${cwd}` : 'la racine'}`, value: '', ok: 'Créer' });
  if (!n) return;
  try { await api('POST', '/api/mkdir', { path: join(cwd, n) }); toast('Dossier créé', 'ok'); } catch (e) { toast(e.message, 'err'); }
});

// ---------- moteur d'envoi ----------
const transfers = []; // envois de cet onglet
const remotes = new Map(); // envois d'autres appareils
let activeFiles = 0;

function enqueue(items) {
  if (!items.length) return;
  for (const { file, rel } of items) {
    transfers.push({
      key: Math.random().toString(36).slice(2), file, name: rel, dir: cwd, size: file.size,
      state: 'queued', msg: 'En attente', done: new Set(), inflight: new Map(), samples: [], speed: 0,
      chunk: 0, n: 0, xhrs: new Set(),
    });
  }
  setTrOpen(true);
  const total = items.reduce((s, i) => s + i.file.size, 0);
  toast(`${items.length} fichier${items.length > 1 ? 's' : ''} ajouté${items.length > 1 ? 's' : ''} (${fmtSize(total)})`);
  dirty();
  pump();
}

function pump() {
  while (activeFiles < CONC_FILES) {
    const u = transfers.find((t) => t.state === 'queued');
    if (!u) break;
    run(u);
  }
}

const chunkLen = (u, i) => Math.min(u.chunk, u.size - i * u.chunk);
function loaded(u) {
  if (u.state === 'done') return u.size;
  let b = 0;
  for (const i of u.done) b += chunkLen(u, i);
  for (const v of u.inflight.values()) b += v;
  return Math.min(b, u.size);
}

async function run(u) {
  activeFiles++;
  u.state = 'init';
  u.msg = 'Préparation…';
  dirty();
  try {
    const r = await api('POST', '/api/upload/init', { dir: u.dir, name: u.name, size: u.size, lastModified: u.file.lastModified });
    u.id = r.id;
    if (remotes.delete(r.id)) dirty();
    u.chunk = r.chunkSize;
    u.n = Math.ceil(u.size / u.chunk);
    u.done = new Set(r.done);
    if (u.state !== 'init') return; // annulé/mis en pause pendant l'init
    u.state = 'uploading';
    u.samples = [];
    u.msg = r.done.length ? `Reprise : ${fmtSize(loaded(u))} déjà sur le serveur` : 'Envoi en cours';
    u.startedAt = performance.now();
    u.startBytes = loaded(u);
    dirty();
    await sendAll(u);
    if (u.state !== 'uploading') return;
    u.state = 'finalizing';
    u.msg = 'Finalisation sur le serveur…';
    dirty();
    const c = await api('POST', `/api/upload/${u.id}/complete`);
    const secs = (performance.now() - u.startedAt) / 1000;
    u.state = 'done';
    u.finishedAt = Date.now();
    const sent = u.size - u.startBytes;
    u.msg = c.path !== join(u.dir, u.name)
      ? `Enregistré sous « ${c.name} »`
      : `Envoyé en ${fmtEta(secs)}${sent > 4 * 1048576 && secs > 0.2 ? ` · moy. ${fmtSpeed(sent / secs)}` : ''}`;
  } catch (e) {
    if (u.state !== 'paused' && u.state !== 'canceled') {
      u.state = 'error';
      u.msg = e.message || 'Erreur';
    }
  } finally {
    activeFiles--;
    u.inflight.clear();
    u.xhrs.clear();
    dirty();
    pump();
    checkAllDone();
  }
}

function sendAll(u) {
  return new Promise((resolve, reject) => {
    const pending = [];
    for (let i = 0; i < u.n; i++) if (!u.done.has(i)) pending.push(i);
    let running = 0;
    let failed = false;
    const launch = () => {
      if (failed) return;
      if (u.state !== 'uploading' && u.state !== 'retry') { if (running === 0) resolve(); return; }
      while (running < CONC_CHUNKS && pending.length) {
        const idx = pending.shift();
        running++;
        chunkWithRetry(u, idx)
          .then(() => { u.done.add(idx); }, (err) => {
            if ((u.state === 'uploading' || u.state === 'retry') && !failed) {
              failed = true;
              abortAll(u);
              reject(err);
            }
          })
          .finally(() => {
            running--;
            u.inflight.delete(idx);
            dirty();
            if (!failed) launch();
          });
      }
      if (!pending.length && running === 0) resolve();
    };
    launch();
  });
}

async function chunkWithRetry(u, idx) {
  for (let a = 0; ; a++) {
    try {
      await sendChunk(u, idx);
      if (u.state === 'retry') { u.state = 'uploading'; u.msg = 'Connexion rétablie, envoi en cours'; }
      return;
    } catch (e) {
      if (e.aborted || (u.state !== 'uploading' && u.state !== 'retry')) throw e;
      if (e.status && e.status >= 400 && e.status < 500) throw e;
      if (a >= MAX_RETRY) throw new Error(`Échec après ${MAX_RETRY} tentatives : ${e.message}`);
      const wait = Math.min(10000, 600 * 2 ** a);
      u.state = 'retry';
      u.msg = `${e.message} — nouvelle tentative ${a + 1}/${MAX_RETRY} dans ${Math.round(wait / 1000)} s`;
      dirty();
      await sleep(wait);
      if (u.state !== 'retry' && u.state !== 'uploading') throw Object.assign(new Error('arrêté'), { aborted: true });
    }
  }
}

function sendChunk(u, idx) {
  return new Promise((resolve, reject) => {
    const start = idx * u.chunk;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/upload/${u.id}/${idx}`);
    for (const [k, v] of Object.entries(hdrs())) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { u.inflight.set(idx, e.loaded); dirty(); };
    xhr.onload = () => {
      u.xhrs.delete(xhr);
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      if (xhr.status === 401) { u.state = 'paused'; u.msg = 'Session expirée — reconnectez-vous puis reprenez'; toLogin(); }
      let msg = `Erreur ${xhr.status}`;
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* ignoré */ }
      u.inflight.delete(idx);
      reject(Object.assign(new Error(msg), { status: xhr.status }));
    };
    xhr.onerror = () => { u.xhrs.delete(xhr); u.inflight.delete(idx); reject(new Error('Connexion interrompue')); };
    xhr.onabort = () => { u.xhrs.delete(xhr); u.inflight.delete(idx); reject(Object.assign(new Error('annulé'), { aborted: true })); };
    u.xhrs.add(xhr);
    xhr.send(u.file.slice(start, start + chunkLen(u, idx)));
  });
}

function abortAll(u) { for (const x of [...u.xhrs]) x.abort(); }

function pause(u) {
  if (!['uploading', 'retry', 'init', 'queued'].includes(u.state)) return;
  u.state = 'paused';
  u.msg = 'En pause — la progression est conservée sur le serveur';
  abortAll(u);
  dirty();
}
function resume(u) {
  u.state = 'queued';
  u.msg = 'En attente de reprise';
  dirty();
  pump();
}
async function cancel(u) {
  const wasActive = !['done', 'error', 'canceled'].includes(u.state);
  u.state = 'canceled';
  u.msg = 'Annulé';
  abortAll(u);
  dirty();
  if (u.id && wasActive) api('DELETE', `/api/upload/${u.id}`).catch(() => {});
  setTimeout(() => removeTransfer(u), 1500);
}
function removeTransfer(u) {
  const i = transfers.indexOf(u);
  if (i >= 0) transfers.splice(i, 1);
  dirty();
}

function checkAllDone() {
  const busy = transfers.some((t) => ['queued', 'init', 'uploading', 'retry', 'finalizing'].includes(t.state));
  if (busy || !transfers.length) return;
  const done = transfers.filter((t) => t.state === 'done' && !t.notified);
  if (!done.length) return;
  done.forEach((t) => { t.notified = true; });
  const err = transfers.filter((t) => t.state === 'error').length;
  toast(err ? `${done.length} envoyé${done.length > 1 ? 's' : ''}, ${err} en erreur` : `Envoi terminé : ${done.length} fichier${done.length > 1 ? 's' : ''}`, err ? 'err' : 'ok');
}

window.addEventListener('beforeunload', (e) => {
  if (leaving) return;
  if (transfers.some((t) => ['queued', 'init', 'uploading', 'retry', 'finalizing'].includes(t.state))) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------- rendu des transferts (temps réel) ----------
const LABEL = {
  queued: 'En attente', init: 'Préparation', uploading: 'Envoi', retry: 'Nouvel essai', paused: 'Pause',
  finalizing: 'Finalisation', done: 'Terminé', error: 'Erreur', canceled: 'Annulé', remote: 'Reçoit', stalled: 'Interrompu',
};
const GLYPH = {
  uploading: '<svg viewBox="0 0 24 24"><path d="M12 18V6m0 0-5 5m5-5 5 5"/></svg>',
  remote: '<svg viewBox="0 0 24 24"><path d="M12 6v12m0 0-5-5m5 5 5-5"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4"/></svg>',
  done: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  paused: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
  stalled: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
  error: '<svg viewBox="0 0 24 24"><path d="M12 6v7.5M12 17.5v.5"/></svg>',
  canceled: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>',
};
const els = new Map();
let isDirty = true;
function dirty() { isDirty = true; }

function sample(t, bytes, now) {
  t.samples.push([now, bytes]);
  while (t.samples.length > 2 && now - t.samples[0][0] > 3000) t.samples.shift();
  const [t0, b0] = t.samples[0];
  t.speed = now - t0 > 400 ? Math.max(0, ((bytes - b0) * 1000) / (now - t0)) : t.speed || 0;
}

function tick() {
  const now = performance.now();
  for (const t of transfers) {
    if (t.state === 'uploading' || t.state === 'retry') sample(t, loaded(t), now);
    else t.speed = 0;
  }
  for (const r of remotes.values()) if (r.state === 'remote') sample(r, r.received, now);
  isDirty = true;
}
setInterval(tick, 500);

function itemEl(key, isRemote) {
  let el = els.get(key);
  if (el) return el;
  el = document.createElement('li');
  el.className = 'titem';
  el.innerHTML = `<div class="tring"><svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="15.5"/><circle class="val" cx="18" cy="18" r="15.5" pathLength="100"/></svg><span class="glyph"></span></div>
    <div class="tbody"><div class="trow"><span class="tname"></span><span class="badge"></span></div>
    <div class="tsub"></div><div class="tmeta"><span class="tl"></span><span class="tr"></span></div><div class="tmsg"></div></div>
    <div class="tbtns"></div>`;
  el.r = {
    badge: el.querySelector('.badge'), name: el.querySelector('.tname'), btns: el.querySelector('.tbtns'),
    sub: el.querySelector('.tsub'), ring: el.querySelector('.val'), glyph: el.querySelector('.glyph'),
    l: el.querySelector('.tl'), r: el.querySelector('.tr'), msg: el.querySelector('.tmsg'),
  };
  el.dataset.key = key;
  el.remote = isRemote;
  els.set(key, el);
  return el;
}

function setText(node, v) { if (node.textContent !== v) node.textContent = v; }

function renderTransfers() {
  if (!isDirty) return;
  isDirty = false;
  const list = $('#tlist');
  const all = [
    ...[...remotes.values()].map((r) => ({ ...r, key: `r:${r.id}`, remote: true })),
    ...transfers,
  ];
  // ordre : actifs d'abord, puis en attente, puis terminés
  const rank = { uploading: 0, retry: 0, remote: 0, init: 1, finalizing: 1, paused: 2, stalled: 2, queued: 3, error: 4, done: 5, canceled: 6 };
  all.sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
  const shown = all.slice(0, 200);
  const keep = new Set(shown.map((t) => t.key));
  for (const [k, el] of els) if (!keep.has(k)) { el.remove(); els.delete(k); }

  let prev = null;
  for (const t of shown) {
    const el = itemEl(t.key, t.remote);
    const lb = t.remote ? t.received : loaded(t);
    const pct = t.size ? (lb / t.size) * 100 : (t.state === 'done' ? 100 : 0);
    el.dataset.s = t.state;
    setText(el.r.badge, t.state === 'uploading' || t.state === 'remote' ? `${Math.floor(pct)} %` : LABEL[t.state]);
    setText(el.r.name, t.name.split('/').pop());
    el.r.name.title = t.name;
    const where = `/${join(t.dir, t.name.split('/').slice(0, -1).join('/'))}`;
    setText(el.r.sub, t.remote ? `${t.user === (user || me) ? 'Vous' : t.user} → ${where}` : `Vers ${where}`);
    el.r.ring.style.strokeDashoffset = (100 - pct).toFixed(2);
    const g = GLYPH[t.state] || '';
    if (el.r.glyph.dataset.g !== t.state) { el.r.glyph.dataset.g = t.state; el.r.glyph.innerHTML = g; }
    setText(el.r.l, `${fmtSize(lb)} / ${fmtSize(t.size)}`);
    let right = '';
    if ((t.state === 'uploading' || t.state === 'remote') && t.speed > 0) right = `${fmtSpeed(t.speed)} · reste ${fmtEta((t.size - lb) / t.speed)}`;
    else if (t.state === 'uploading' || t.state === 'remote') right = 'calcul du débit…';
    setText(el.r.r, right);
    let msg = t.remote ? (t.state === 'done' ? 'Reçu ✓' : '') : t.msg;
    if (t.state === 'stalled') {
      msg = t.user === (user || me)
        ? 'Envoi interrompu (page rechargée ou connexion coupée). Redéposez le même fichier pour reprendre là où il s\'est arrêté.'
        : 'Envoi interrompu. Il reprendra si l\'expéditeur redépose le fichier.';
    }
    if (!t.remote && t.state === 'uploading' && t.n > 1) msg = `${t.msg} · morceaux ${t.done.size}/${t.n} · ${t.inflight.size} en parallèle`;
    setText(el.r.msg, msg || '');
    el.r.msg.hidden = !msg;
    if (t.remote) {
      const sig = t.state === 'stalled' ? 'rcancel' : '';
      if (el.r.btns.dataset.sig !== sig) {
        el.r.btns.dataset.sig = sig;
        el.r.btns.innerHTML = sig ? `<button class="ib" data-t="rcancel" title="Abandonner cet envoi" aria-label="Abandonner cet envoi">${I.x}</button>` : '';
      }
    } else {
      const btns = [];
      if (['uploading', 'retry', 'init', 'queued'].includes(t.state)) btns.push(['pause', 'Mettre en pause', I.pause]);
      if (t.state === 'paused') btns.push(['resume', 'Reprendre', I.play]);
      if (t.state === 'error') btns.push(['resume', 'Réessayer', I.retry]);
      if (t.state !== 'done' && t.state !== 'canceled' && t.state !== 'finalizing') btns.push(['cancel', 'Annuler', I.x]);
      if (t.state === 'done') btns.push(['remove', 'Retirer de la liste', I.x]);
      const sig = btns.map((b) => b[0]).join(',');
      if (el.r.btns.dataset.sig !== sig) {
        el.r.btns.dataset.sig = sig;
        el.r.btns.innerHTML = btns.map(([a, l, ic]) => `<button class="ib" data-t="${a}" title="${l}" aria-label="${l}">${ic}</button>`).join('');
      }
    }
    // ne déplace le nœud que si l'ordre change
    const expected = prev ? prev.nextSibling : list.firstChild;
    if (expected !== el) list.insertBefore(el, expected);
    prev = el;
  }

  // résumé global
  const mine = transfers.filter((t) => t.state !== 'canceled');
  const active = mine.filter((t) => ['queued', 'init', 'uploading', 'retry', 'finalizing', 'paused'].includes(t.state));
  const running = mine.filter((t) => ['uploading', 'retry', 'init', 'finalizing'].includes(t.state));
  const remoteActive = [...remotes.values()].filter((r) => r.state === 'remote');
  const speed = mine.reduce((s, t) => s + (t.speed || 0), 0);
  $('#tEmpty').hidden = all.length > 0;
  setCount('#cTransfers', active.length + remoteActive.length);
  $('#clearDone').hidden = !mine.some((t) => t.state === 'done' || t.state === 'error');
  const sum = $('#summary');
  const topbar = $('#topbar');
  if (active.length) {
    const tot = active.reduce((s, t) => s + t.size, 0);
    const got = active.reduce((s, t) => s + loaded(t), 0);
    const pct = tot ? (got / tot) * 100 : 100;
    const queued = active.filter((t) => t.state === 'queued').length;
    const paused = active.filter((t) => t.state === 'paused').length;
    const bits = [`${running.length} en cours`];
    if (queued) bits.push(`${queued} en attente`);
    if (paused) bits.push(`${paused} en pause`);
    sum.hidden = false;
    const eta = speed > 0 ? ` · reste ${fmtEta((tot - got) / speed)}` : '';
    setText($('#sumLeft'), `${bits.join(', ')} · ${fmtSize(got)} sur ${fmtSize(tot)}`);
    setText($('#sumRight'), `${Math.floor(pct)} %  ${speed > 0 ? `${fmtSpeed(speed)}${eta}` : ''}`);
    $('#sumRing').style.strokeDashoffset = (100 - pct).toFixed(2);
    topbar.hidden = false;
    $('#topbarFill').style.width = `${pct.toFixed(2)}%`;
    setText($('#topbarText'), `Envoi ${Math.floor(pct)} % · ${fmtSize(got)} / ${fmtSize(tot)} · ${fmtSpeed(speed)}${eta}`);
    document.title = `↑ ${Math.floor(pct)} % · Partage`;
  } else {
    sum.hidden = true;
    if (remoteActive.length) {
      const r = remoteActive[0];
      topbar.hidden = false;
      $('#topbarFill').style.width = `${r.size ? ((r.received / r.size) * 100).toFixed(2) : 0}%`;
      setText($('#topbarText'), `${r.user} envoie ${r.name.split('/').pop()}${remoteActive.length > 1 ? ` (+${remoteActive.length - 1})` : ''}`);
    } else topbar.hidden = true;
    document.title = 'Partage';
  }
}
(function frame() { renderTransfers(); requestAnimationFrame(frame); })();

$('#tlist').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-t]');
  if (!b) return;
  const key = b.closest('.titem').dataset.key;
  if (b.dataset.t === 'rcancel') {
    const id = key.slice(2);
    api('DELETE', `/api/upload/${id}`).then(() => { remotes.delete(id); dirty(); }, (err) => toast(err.message, 'err'));
    return;
  }
  const u = transfers.find((t) => t.key === key);
  if (!u) return;
  ({ pause, resume, cancel, remove: removeTransfer })[b.dataset.t](u);
});
$('#clearDone').addEventListener('click', () => {
  for (const t of [...transfers]) if (t.state === 'done' || t.state === 'error') removeTransfer(t);
  for (const [id, r] of remotes) if (r.state === 'done') remotes.delete(id);
  dirty();
});

// ---------- sélection & glisser-déposer ----------
$('#pickFiles').addEventListener('click', () => $('#fileInput').click());
$('#pickFolder').addEventListener('click', () => $('#dirInput').click());
$('#drop').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', (e) => {
  enqueue([...e.target.files].map((f) => ({ file: f, rel: f.name })));
  e.target.value = '';
});
$('#dirInput').addEventListener('change', (e) => {
  enqueue([...e.target.files].map((f) => ({ file: f, rel: f.webkitRelativePath || f.name })));
  e.target.value = '';
});

async function walk(entry, prefix, out) {
  if (entry.isFile) {
    const f = await new Promise((res, rej) => entry.file(res, rej));
    out.push({ file: f, rel: prefix + f.name });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      await Promise.all(batch.map((x) => walk(x, `${prefix}${entry.name}/`, out)));
    }
  }
}

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  $('#overlay').classList.add('on');
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; $('#overlay').classList.remove('on'); }
});
window.addEventListener('drop', async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#overlay').classList.remove('on');
  const dt = e.dataTransfer;
  const ents = [...dt.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!ents.length) { enqueue([...dt.files].map((f) => ({ file: f, rel: f.name }))); return; }
  const hasDir = ents.some((x) => x.isDirectory);
  if (hasDir) toast('Analyse des dossiers…');
  const out = [];
  try { await Promise.all(ents.map((x) => walk(x, '', out))); } catch (err) { toast(`Lecture impossible : ${err.message}`, 'err'); }
  enqueue(out);
});

// ---------- temps réel ----------
const myName = () => user || me;
function setWho() {
  const inp = $('#meName');
  if (document.activeElement !== inp) inp.value = user;
  inp.placeholder = me ? `Vide : ${me}` : 'Vide : votre adresse IP';
  $('#meInfo').textContent = `Affiché aux autres sous le nom « ${myName() || '…'} ».`;
}
let devices = [];
function renderPresence(users, count) {
  devices = users;
  $('#online').textContent = `${count} appareil${count > 1 ? 's' : ''} connecté${count > 1 ? 's' : ''}`;
  $('#devList').innerHTML = users.map((u) => `<li><span class="dot"></span><span>${esc(u)}</span>${u === myName() ? '<span class="me">vous</span>' : ''}</li>`).join('');
  // destinataires possibles d'un texte
  const sel = $('#clipTo');
  const cur = sel.value;
  const others = users.filter((u) => u !== myName());
  sel.innerHTML = '<option value="">Tous les appareils</option>' + others.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('')
    + (cur && !others.includes(cur) ? `<option value="${esc(cur)}">${esc(cur)} (hors ligne)</option>` : '');
  sel.value = cur;
}
let lastStats = null;
function renderStats(s) {
  if (!s) return;
  lastStats = s;
  const used = s.total - s.free;
  const pct = s.total ? (used / s.total) * 100 : 0;
  for (const id of ['#diskFill', '#stFill']) $(id).style.width = `${pct.toFixed(1)}%`;
  $('#disk').classList.toggle('high', pct > 90);
  $('#diskText').textContent = `Serveur : ${fmtSize(used)} sur ${fmtSize(s.total)}`;
  $('#stSub').textContent = `${fmtSize(used)} utilisés sur ${fmtSize(s.total)}, ${fmtSize(s.free)} libres (${pct.toFixed(0)} %)`;
}
// espace du Drive, dans la barre latérale et en haut de Réglages, Stockage
function renderDriveSpace(d) {
  const q = d && d.connected ? d.quota : null;
  const pct = q && q.limit ? Math.min(100, (q.usage / q.limit) * 100) : 0;
  $('#diskDriveText').hidden = !q;
  $('#diskDriveMeter').hidden = !(q && q.limit);
  $('#stDrvMeter').hidden = !(q && q.limit);
  for (const id of ['#diskDriveFill', '#stDrvFill']) $(id).style.width = `${pct.toFixed(1)}%`;
  if (q) $('#diskDriveText').textContent = q.limit ? `Drive : ${fmtSize(q.usage)} sur ${fmtSize(q.limit)}` : `Drive : ${fmtSize(q.usage)}`;
  $('#stDrvSub').textContent = !d || !d.connected ? 'Non connecté'
    : q ? (q.limit ? `${fmtSize(q.usage)} utilisés sur ${fmtSize(q.limit)}, ${fmtSize(Math.max(0, q.limit - q.usage))} libres (${pct.toFixed(0)} %)` : `${fmtSize(q.usage)} utilisés (espace illimité)`)
    : d.problem ? 'Espace inconnu : Google refuse la lecture (voir plus bas)' : 'Lecture en cours…';
}

// ---------- activité ----------
const ACT_GROUP = {
  upload: 'files', 'upload-start': 'files', cancel: 'files', mkdir: 'files', delete: 'files', rename: 'files',
  share: 'links', unshare: 'links', download: 'links', clip: 'clips', clear: 'clips', note: 'notes', login: 'login',
};
const ACT_LABEL = { files: 'Fichiers', links: 'Liens publics', clips: 'Presse-papiers', notes: 'Notes', login: 'Connexions' };
let activityList = [];
let actFilter = null;
const dayKey = (t) => new Date(t).toDateString();
function dayLabel(t) {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Aujourd\'hui';
  if (d.toDateString() === y.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}
function renderFeed() {
  const want = actFilter ? actFilter.values('g') : [];
  const list = activityList.filter((a) => !want.length || want.includes(ACT_GROUP[a.kind] || 'files')).slice(-150).reverse();
  let day = '';
  let html = '';
  for (const a of list) {
    if (dayKey(a.t) !== day) { day = dayKey(a.t); html += `<li class="day">${esc(dayLabel(a.t))}</li>`; }
    html += `<li class="${a.fresh ? 'new' : ''}"><span class="k ${esc(a.kind)}"></span><span class="txt"><span class="who">${esc(a.user)}</span> ${esc(a.text)}</span><time>${tf.format(a.t)}</time></li>`;
    a.fresh = false;
  }
  $('#feed').innerHTML = html;
  $('#feedEmpty').hidden = list.length > 0;
  $('#feedEmpty').textContent = activityList.length ? 'Aucune activité de ce type.' : 'Rien pour l\'instant.';
  $('#clearFeed').hidden = activityList.length === 0;
}
function addActivity(item, fresh) {
  activityList.push({ ...item, fresh });
  if (activityList.length > 200) activityList.shift();
  renderFeed();
}
function upsertRemote(up) {
  if (up.tab === TAB) return;
  if (transfers.some((t) => t.id === up.id && !['done', 'canceled', 'error'].includes(t.state))) return;
  let r = remotes.get(up.id);
  if (!r) { r = { ...up, state: 'remote', samples: [], speed: 0 }; remotes.set(up.id, r); }
  if (r.received !== up.received) r.lastMove = Date.now();
  Object.assign(r, up);
  if (r.state !== 'done') r.state = up.stalled ? 'stalled' : 'remote';
  dirty();
}

let es = null;
let lastBeat = 0; // dernier message reçu (le serveur en envoie un toutes les 20 s)
let downSince = 0; // début de la coupure en cours
let retryT = null;
let retryN = 0;
function connect() {
  clearTimeout(retryT);
  if (es) es.close();
  es = new EventSource(`/api/events${user ? `?u=${enc(user)}` : ''}`);
  const live = $('#live');
  es.onopen = () => {
    lastBeat = Date.now(); downSince = 0; retryN = 0;
    live.dataset.state = 'on'; $('#liveText').textContent = 'En direct';
    $('#offline').hidden = true;
  };
  es.onerror = () => {
    live.dataset.state = 'off';
    $('#liveText').textContent = 'Reconnexion…';
    if (!downSince) downSince = Date.now();
    // un flux SSE refusé (401) ne se reconnecte pas : on vérifie la session
    fetch('/api/stats', { headers: hdrs() }).then((r) => { if (r.status === 401) toLogin(); }, () => {});
    // réponse d'erreur (502 de Cloudflare pendant un redémarrage…) : le navigateur abandonne, on relance nous-mêmes
    if (es.readyState === EventSource.CLOSED) retryT = setTimeout(connect, Math.min(30000, 1000 * 2 ** retryN++));
  };
  es.onmessage = (m) => {
    lastBeat = Date.now();
    const ev = JSON.parse(m.data);
    switch (ev.type) {
      case 'ping': break;
      case 'hello':
        me = ev.you;
        setWho();
        activityList = ev.activity.slice();
        renderFeed();
        tags = ev.tags || {};
        renderTagFilters();
        remotes.clear();
        for (const up of ev.uploads) if (up.tab !== TAB) upsertRemote({ ...up, stale: true });
        renderStats(ev.stats);
        renderPresence(ev.users, ev.count);
        sharesList = ev.shares || [];
        renderShares();
        clipsList = ev.clips || [];
        renderClips();
        addresses = ev.addresses || [];
        publicUrl = ev.publicUrl || null;
        renderShareScope();
        reloadSoon();
        break;
      case 'shares': sharesList = ev.shares; renderShares(); break;
      case 'public-url': publicUrl = ev.url; addresses = ev.addresses || addresses; renderShareScope(); break;
      case 'clips': clipsList = ev.clips; renderClips(); break;
      case 'clip-add':
        clipsList.unshift({ ...ev.clip, fresh: true });
        if (clipsList.length > 100) clipsList.length = 100;
        if (ev.clip.by !== myName() && clipForMe(ev.clip)) {
          if (section !== 'clips') unreadClips++;
          notify('clip', `${ev.clip.by} a partagé un texte`, ev.clip.secret ? 'Texte secret' : ev.clip.text.slice(0, 120));
        }
        renderClips();
        break;
      case 'clip-del': clipsList = clipsList.filter((c) => c.id !== ev.id); revealed.delete(ev.id); renderClips(); break;
      case 'clip-copied': { const c = clipsList.find((x) => x.id === ev.id); if (c) { c.copies = ev.copies; renderClips(); } break; }
      case 'devices': if (section === 'settings' && rubric === 'security') loadSecurity(); break;
      case 'drive': renderDrive(ev.drive); break;
      case 'note': if (myNotes[ev.code]) { if (ev.deleted) { delete myNotes[ev.code]; nkeys.del(ev.code); renderNotes(); } else refreshNote(ev.code); } break;
      case 'presence': renderPresence(ev.users, ev.count); break;
      case 'stats': renderStats(ev.stats); break;
      case 'activity': addActivity(ev.item, true); break;
      case 'activity-clear': activityList = []; renderFeed(); break;
      case 'tags': tags = ev.tags || {}; renderTagFilters(); renderList(); renderNotes(); break;
      case 'change': reloadSoon(); break;
      case 'progress': upsertRemote(ev.upload); break;
      case 'upload-done': {
        const r = remotes.get(ev.id);
        if (r) {
          if (r.state !== 'done') notify('file', `${r.user} a envoyé un fichier`, r.name.split('/').pop());
          r.state = 'done';
          r.received = r.size;
          dirty();
          setTimeout(() => { remotes.delete(ev.id); dirty(); }, 6000);
        }
        break;
      }
      case 'upload-cancel': {
        remotes.delete(ev.id);
        const mine = transfers.find((t) => t.id === ev.id && !['done', 'canceled'].includes(t.state));
        if (mine) { mine.state = 'canceled'; mine.msg = 'Annulé (supprimé du serveur)'; abortAll(mine); }
        dirty();
        break;
      }
    }
  };
}

// envois « fantômes » d'autres appareils : on les masque s'ils ne bougent plus
setInterval(() => {
  const now = Date.now();
  for (const r of remotes.values()) {
    if (r.state !== 'remote') continue;
    if (r.lastReceived !== r.received) { r.lastReceived = r.received; r.lastMove = now; }
    r.stalled = now - (r.lastMove || now) > 20000;
  }
  for (const r of remotes.values()) if (r.state === 'remote' && r.stalled && r.speed === 0) { r.state = 'stalled'; dirty(); }
}, 5000);

$('#clearFeed').addEventListener('click', async () => {
  const ok = await ask({
    title: 'Effacer l\'historique ?',
    text: 'L\'activité sera effacée pour tous les appareils connectés. Les fichiers ne sont pas touchés.',
    ok: 'Effacer', danger: true,
  });
  if (!ok) return;
  try { await api('DELETE', '/api/activity'); toast('Historique effacé', 'ok'); } catch (e) { toast(e.message, 'err'); }
});

$('#logoutBtn').addEventListener('click', async () => {
  const busy = transfers.some((t) => ['queued', 'init', 'uploading', 'retry', 'finalizing'].includes(t.state));
  const ok = await ask({
    title: 'Se déconnecter ?',
    text: busy ? 'Des envois sont en cours : ils seront interrompus (la progression reste sur le serveur).' : 'Il faudra saisir à nouveau le mot de passe.',
    ok: 'Se déconnecter', danger: busy,
  });
  if (!ok) return;
  for (const t of transfers) abortAll(t);
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  leaving = true;
  location.href = '/login';
});

$('#meName').addEventListener('change', (e) => {
  user = e.target.value.trim().slice(0, 40);
  store.set('user', user);
  setWho();
  connect();
  toast(user ? `Nom enregistré : ${user}` : 'Nom retiré : votre adresse IP sera affichée', 'ok');
});
$('#meName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('#forgetBtn').addEventListener('click', async () => {
  const ok = await ask({
    title: 'Oublier cet appareil ?',
    text: 'Le nom, les réglages et les liens de modification de vos notes enregistrés dans ce navigateur seront effacés, puis l\'appareil sera déconnecté. Les fichiers et les notes restent sur le serveur, mais vous ne pourrez plus modifier ces notes depuis ici.',
    ok: 'Oublier', danger: true,
  });
  if (!ok) return;
  for (const t of transfers) abortAll(t);
  try {
    for (const k of Object.keys(localStorage)) if (PREF_KEYS.includes(k) || k.startsWith('partage.')) localStorage.removeItem(k);
  } catch { /* stockage indisponible */ }
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  leaving = true;
  location.href = '/login';
});

// ---------- fenêtres flottantes ----------
const pops = [];
function bindPop(btn, pop, onOpen) {
  pops.push([btn, pop]);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = pop.hidden;
    closePops();
    if (open) { onOpen?.(); pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); }
  });
}
function closePops() { for (const [b, p] of pops) { p.hidden = true; b.setAttribute('aria-expanded', 'false'); } }
document.addEventListener('pointerdown', (e) => {
  for (const [b, p] of pops) if (!p.hidden && !p.contains(e.target) && !b.contains(e.target)) { p.hidden = true; b.setAttribute('aria-expanded', 'false'); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pops.some(([, p]) => !p.hidden)) closePops(); });
bindPop($('#trBtn'), $('#trPop'));
function setTrOpen(open) {
  if (open === !$('#trPop').hidden) return;
  if (open) { closePops(); $('#trPop').hidden = false; $('#trBtn').setAttribute('aria-expanded', 'true'); } else closePops();
}

// ---------- sections ----------
const SECTIONS = { clips: 'Presse-papiers', files: 'Fichiers', notes: 'Notes', activity: 'Activité', settings: 'Réglages' };
let section = SECTIONS[store.get('section')] ? store.get('section') : 'clips';
if (cwd) section = 'files';
const narrow = () => matchMedia('(max-width: 860px)').matches;
function setSection(s) {
  section = SECTIONS[s] ? s : 'clips';
  store.set('section', section);
  for (const b of document.querySelectorAll('.nav-item[data-sec]')) {
    const on = b.dataset.sec === section;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== section;
  $('#secTitle').textContent = SECTIONS[section];
  document.title = `${SECTIONS[section]} · Partage`;
  document.body.classList.remove('side-open');
  if (section === 'clips') { unreadClips = 0; renderCounts(); }
  if (section === 'notes') loadMyNotes();
  if (section !== 'files' && selected.size) clearSelection();
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.nav-item[data-sec]')) b.addEventListener('click', () => setSection(b.dataset.sec));
$('#sideToggle').addEventListener('click', () => {
  if (narrow()) document.body.classList.toggle('side-open');
  else { document.body.classList.toggle('side-collapsed'); store.set('side', document.body.classList.contains('side-collapsed') ? 'closed' : ''); }
});
$('#sideBack').addEventListener('click', () => document.body.classList.remove('side-open'));
if (store.get('side') === 'closed') document.body.classList.add('side-collapsed');

function setCount(id, n) {
  const el = $(id);
  el.hidden = !n;
  el.textContent = n > 99 ? '99+' : String(n);
}
let unreadClips = 0;
function renderCounts() {
  setCount('#cClips', unreadClips);
  setCount('#cNotes', Object.keys(myNotes).length);
}

// ---------- thème ----------
const PREF_KEYS = ['user', 'sortKey', 'sortDir', 'view', 'tab', 'section', 'side', 'theme', 'notif', 'shareDefaults'];
function applyTheme(v) {
  const root = document.documentElement;
  if (v === 'light' || v === 'dark') root.dataset.theme = v; else delete root.dataset.theme;
  for (const b of $('#themeSeg').children) b.classList.toggle('on', b.dataset.v === (v || 'auto'));
  const dark = v === 'dark' || (v !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('#themeIc').innerHTML = dark ? I.sun : I.moon;
  $('#themeHint').textContent = v === 'light' ? 'Toujours clair sur cet appareil.' : v === 'dark' ? 'Toujours sombre sur cet appareil.' : 'Suit le réglage clair ou sombre du système.';
}
function setTheme(v) {
  if (v === 'auto') { try { localStorage.removeItem('theme'); } catch { /* indisponible */ } } else store.set('theme', v);
  applyTheme(v);
}
$('#themeSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setTheme(b.dataset.v); });
$('#themeBtn').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  setTheme(dark ? 'light' : 'dark');
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(store.get('theme')));
applyTheme(store.get('theme'));

// ---------- filtre unique, choix multiples ----------
// groups() → [{ id, title, opts: [{ v, label, n }] }] ; ET entre groupes, OU dans un groupe.
function makeFilter(root, groups, onChange) {
  const chosen = new Set();
  root.insertAdjacentHTML('afterbegin', `<div class="popwrap"><button class="btn outline" type="button" aria-haspopup="dialog" aria-expanded="false">${I.filter}<span>Filtrer</span><span class="count" hidden></span></button><div class="popover left" role="dialog" aria-label="Filtrer" hidden></div></div><span class="f-sum"></span>`);
  const btn = root.querySelector('button');
  const pop = root.querySelector('.popover');
  const sum = root.querySelector('.f-sum');
  const labels = new Map();
  const draw = () => {
    const gs = groups().filter((g) => g.opts.length);
    for (const g of gs) for (const o of g.opts) labels.set(`${g.id}:${o.v}`, o.label);
    pop.innerHTML = gs.map((g) => `<div class="f-group"><span class="f-title">${esc(g.title)}</span>${g.opts.map((o) => {
      const k = `${g.id}:${o.v}`;
      return `<label class="f-opt"><input type="checkbox" value="${esc(k)}"${chosen.has(k) ? ' checked' : ''}><span>${esc(o.label)}</span>${o.n != null ? `<span class="n">${o.n}</span>` : ''}</label>`;
    }).join('')}</div>`).join('') + `<div class="f-foot"><button type="button" class="link" data-reset>Tout afficher</button></div>`;
  };
  const summary = () => {
    const n = chosen.size;
    btn.querySelector('.count').hidden = !n;
    btn.querySelector('.count').textContent = String(n);
    sum.textContent = n ? [...chosen].map((k) => labels.get(k) || k.split(':').slice(1).join(':')).join(', ') : '';
  };
  bindPop(btn, pop, draw);
  pop.addEventListener('change', (e) => {
    const k = e.target.value;
    if (e.target.checked) chosen.add(k); else chosen.delete(k);
    summary();
    onChange();
  });
  pop.addEventListener('click', (e) => {
    if (!e.target.closest('[data-reset]')) return;
    chosen.clear();
    for (const c of pop.querySelectorAll('input')) c.checked = false;
    summary();
    onChange();
  });
  return {
    values: (g) => [...chosen].filter((k) => k.startsWith(`${g}:`)).map((k) => k.slice(g.length + 1)),
    prune(valid) { let ch = false; for (const k of [...chosen]) if (!valid.has(k)) { chosen.delete(k); ch = true; } if (ch) { summary(); onChange(); } },
  };
}
const FILE_KINDS = [['dir', 'Dossiers'], ['img', 'Photos et images'], ['vid', 'Vidéos'], ['doc', 'Documents'], ['arc', 'Archives'], ['other', 'Autres']];
function fileKind(e) {
  if (e.dir) return 'dir';
  const k = EXTMAP[extOf(e.name)];
  return k === 'img' || k === 'vid' || k === 'doc' || k === 'arc' ? k : 'other';
}
function allTags(prefix) {
  const n = new Map();
  for (const [k, v] of Object.entries(tags)) if (!prefix || k.startsWith(prefix)) for (const x of v) n.set(x, (n.get(x) || 0) + 1);
  return [...n.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
}
const tagLine = (list) => (list.length ? `<span class="tags-line">${list.map((x) => `<span class="tagb out">${esc(x)}</span>`).join('')}</span>` : '');
let fileFilter = null;
let noteFilter = null;
fileFilter = makeFilter($('#fileFilter'), () => {
  const count = (k) => entries.filter((e) => fileKind(e) === k).length;
  const here = new Map();
  for (const e of entries) for (const x of tagsOf(`f:${join(cwd, e.name)}`)) here.set(x, (here.get(x) || 0) + 1);
  return [
    { id: 'k', title: 'Type', opts: FILE_KINDS.map(([v, label]) => ({ v, label, n: count(v) })).filter((o) => o.n) },
    { id: 't', title: 'Étiquettes', opts: [...here.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([v, n]) => ({ v, label: v, n })) },
  ];
}, () => { renderList(); });
noteFilter = makeFilter($('#noteFilter'), () => [
  { id: 't', title: 'Étiquettes', opts: allTags('n:').map(([v, n]) => ({ v, label: v, n })) },
  { id: 's', title: 'État', opts: [{ v: 'locked', label: 'Protégées par mot de passe' }, { v: 'open', label: 'Sans mot de passe' }] },
], () => renderNotes());
actFilter = makeFilter($('#actFilter'), () => {
  const n = {};
  for (const a of activityList) { const g = ACT_GROUP[a.kind] || 'files'; n[g] = (n[g] || 0) + 1; }
  return [{ id: 'g', title: 'Type d\'activité', opts: Object.entries(ACT_LABEL).map(([v, label]) => ({ v, label, n: n[v] || 0 })) }];
}, () => renderFeed());
function renderTagFilters() {
  const valid = new Set(allTags().map(([x]) => `t:${x}`));
  for (const k of FILE_KINDS) valid.add(`k:${k[0]}`);
  fileFilter.prune(valid);
  noteFilter.prune(new Set([...allTags('n:').map(([x]) => `t:${x}`), 's:locked', 's:open']));
}

// ---------- étiquettes ----------
let tagTarget = null;
function openTags(key, label) {
  tagTarget = { key, picked: new Set(tagsOf(key)) };
  $('#tagsFor').textContent = label;
  $('#tagNew').value = '';
  drawTagPicks();
  $('#tagsDlg').showModal();
}
function drawTagPicks() {
  const known = new Set([...allTags().map(([x]) => x), ...tagTarget.picked]);
  if (!known.size) for (const x of ['Réseau', 'NetBox', 'Linux', 'Cours']) known.add(x);
  $('#tagPicks').innerHTML = [...known].sort((a, b) => a.localeCompare(b, 'fr')).map((x) => `<button type="button" aria-pressed="${tagTarget.picked.has(x)}" data-tag="${esc(x)}">${esc(x)}</button>`).join('');
}
$('#tagPicks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const x = b.dataset.tag;
  if (tagTarget.picked.has(x)) tagTarget.picked.delete(x); else tagTarget.picked.add(x);
  b.setAttribute('aria-pressed', String(tagTarget.picked.has(x)));
});
function addNewTag() {
  const x = $('#tagNew').value.trim().slice(0, 24);
  if (!x) return;
  tagTarget.picked.add(x);
  $('#tagNew').value = '';
  drawTagPicks();
}
$('#tagAdd').addEventListener('click', addNewTag);
$('#tagNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNewTag(); } });
$('#tagsDlg').addEventListener('close', async () => {
  if ($('#tagsDlg').returnValue !== 'ok' || !tagTarget) return;
  if ($('#tagNew').value.trim()) addNewTag();
  try {
    await api('PUT', '/api/tags', { key: tagTarget.key, tags: [...tagTarget.picked] });
    toast(tagTarget.picked.size ? 'Étiquettes enregistrées' : 'Étiquettes retirées', 'ok');
  } catch (err) { toast(err.message, 'err'); }
});

// ---------- réglages ----------
const RUBRICS = { general: 'Général', security: 'Sécurité', share: 'Partage', storage: 'Stockage' };
let rubric = 'general';
function setRubric(r) {
  rubric = RUBRICS[r] ? r : 'general';
  if (rubric === 'security') loadSecurity();
  if (rubric === 'storage') loadDrive();
  $('#rubricLabel').textContent = RUBRICS[rubric];
  for (const b of $('#rubricMenu').children) b.setAttribute('aria-checked', String(b.dataset.rub === rubric));
  for (const p of document.querySelectorAll('[data-rub-panel]')) p.hidden = p.dataset.rubPanel !== rubric;
}
bindPop($('#rubricBtn'), $('#rubricMenu'));
$('#rubricMenu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rub]');
  if (!b) return;
  setRubric(b.dataset.rub);
  closePops();
});
setRubric('general');

// valeurs proposées pour les liens publics et durée des secrets
function readJsonPref(k, def) { try { return { ...def, ...JSON.parse(store.get(k) || '{}') }; } catch { return { ...def }; } }
const SHARE_DEF = { exp: 604800, max: 0, pw: false, ttl: 5 };
const shareDefaults = () => readJsonPref('shareDefaults', SHARE_DEF);
const secretTtl = () => shareDefaults().ttl;
const ttlLabel = (m) => (m >= 60 ? `${m / 60} h` : `${m} minute${m > 1 ? 's' : ''}`);
function saveDefaults(patch) { store.set('shareDefaults', JSON.stringify({ ...shareDefaults(), ...patch })); }
function drawDefaults() {
  const d = shareDefaults();
  $('#defExp').value = String(d.exp);
  $('#defMax').value = String(d.max);
  $('#defTtl').value = String(d.ttl);
  $('#defPw').setAttribute('aria-checked', String(d.pw));
}
$('#defExp').addEventListener('change', (e) => { saveDefaults({ exp: Number(e.target.value) }); toast('Expiration proposée enregistrée', 'ok'); });
$('#defMax').addEventListener('change', (e) => { saveDefaults({ max: Number(e.target.value) }); toast('Nombre de téléchargements enregistré', 'ok'); });
$('#defTtl').addEventListener('change', (e) => { saveDefaults({ ttl: Number(e.target.value) }); setClipSecret(clipSecret); toast(`Les secrets seront effacés après ${ttlLabel(Number(e.target.value))}`, 'ok'); });
$('#defPw').addEventListener('click', () => { saveDefaults({ pw: !shareDefaults().pw }); drawDefaults(); });
drawDefaults();

// notifications du navigateur
const notifPrefs = () => readJsonPref('notif', { file: false, clip: false });
function drawNotif() {
  const n = notifPrefs();
  const granted = 'Notification' in window && Notification.permission === 'granted';
  for (const b of document.querySelectorAll('[data-notif]')) b.setAttribute('aria-checked', String(granted && n[b.dataset.notif]));
  $('#notifHint').textContent = !('Notification' in window) ? 'Ce navigateur ne gère pas les notifications.'
    : !window.isSecureContext ? 'Les notifications demandent une connexion sécurisée (https).'
    : Notification.permission === 'denied' ? 'Notifications bloquées : autorisez-les dans les réglages du navigateur pour ce site.'
    : 'Sur cet appareil, quand l\'onglet est ouvert en arrière-plan.';
}
for (const b of document.querySelectorAll('[data-notif]')) {
  b.addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    const k = b.dataset.notif;
    const n = notifPrefs();
    if (!n[k] && Notification.permission !== 'granted') {
      const r = await Notification.requestPermission().catch(() => 'denied');
      if (r !== 'granted') { drawNotif(); return; }
    }
    n[k] = !(n[k] && Notification.permission === 'granted');
    store.set('notif', JSON.stringify(n));
    drawNotif();
  });
}
function notify(kind, title, body) {
  if (!document.hidden || !notifPrefs()[kind] || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, tag: `partage-${kind}` }); } catch { /* indisponible */ }
}
drawNotif();

// mot de passe du serveur
function pwStrength(s) {
  let n = 0;
  if (s.length >= 8) n++;
  if (s.length >= 12) n++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) n++;
  if (/\d/.test(s)) n++;
  if (/[^A-Za-z0-9]/.test(s)) n++;
  return n;
}
function checkPwForm() {
  const a = $('#pwNew').value;
  const b = $('#pwConf').value;
  const s = pwStrength(a);
  $('#pwStrength').textContent = !a ? 'Au moins 8 caractères.' : a.length < 8 ? `Encore ${8 - a.length} caractère${8 - a.length > 1 ? 's' : ''} au minimum.` : s >= 4 ? 'Solide.' : s >= 3 ? 'Correct. Plus long, il serait plus sûr.' : 'Faible : ajoutez des chiffres, des majuscules ou des symboles.';
  $('#pwMismatch').hidden = !b || a === b;
  $('#pwGo').disabled = !$('#pwCur').value || a.length < 8 || a !== b;
}
for (const id of ['#pwCur', '#pwNew', '#pwConf']) $(id).addEventListener('input', () => { $('#pwErr').hidden = true; checkPwForm(); });
$('#pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  checkPwForm();
  if ($('#pwGo').disabled) return;
  const ok = await ask({ title: 'Changer le mot de passe ?', text: 'Tous les autres appareils seront déconnectés et devront saisir le nouveau mot de passe. Celui-ci reste connecté.', ok: 'Changer' });
  if (!ok) return;
  $('#pwGo').disabled = true;
  try {
    await api('POST', '/api/password', { current: $('#pwCur').value, next: $('#pwNew').value });
    for (const id of ['#pwCur', '#pwNew', '#pwConf']) $(id).value = '';
    checkPwForm();
    toast('Mot de passe changé. Les autres appareils doivent se reconnecter.', 'ok');
  } catch (err) {
    $('#pwErr').textContent = err.message;
    $('#pwErr').hidden = false;
    checkPwForm();
  }
});

// appareils connectés et clés d'accès
async function loadSecurity() {
  try {
    const [d, k] = await Promise.all([api('GET', '/api/devices'), api('GET', '/api/keys')]);
    renderDevices(d.devices);
    renderKeys(k.keys);
  } catch (err) { toast(err.message, 'err'); }
}
function seenText(d) { return d.online ? 'en ligne' : `vu ${fmtDate(d.seen)}`; }
function renderDevices(list) {
  $('#devTable').innerHTML = list.map((d) => `<li data-id="${esc(d.id)}"><span class="dot${d.online ? '' : ' off'}"></span>
    <span class="dl-body"><strong>${esc(d.name)}${d.me ? ' <span class="tagb">cet appareil</span>' : ''}</strong>
    <span class="muted-txt">${esc(d.device)}, ${esc(d.ip)}, ${seenText(d)}, connecté ${fmtDate(d.created)}</span></span>
    ${d.me ? '' : '<button class="btn outline sm" data-dev="kick">Déconnecter</button>'}</li>`).join('');
  const others = list.filter((d) => !d.me).length;
  $('#devKickAll').hidden = others === 0;
  $('#devSub').textContent = `${list.length} appareil${list.length > 1 ? 's' : ''} avec une session ouverte, ${list.filter((d) => d.online).length} en ligne maintenant.`;
}
$('#devTable').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-dev]');
  if (!b) return;
  const li = b.closest('li');
  const name = li.querySelector('strong').textContent;
  const ok = await ask({ title: `Déconnecter ${name} ?`, text: 'Cet appareil devra saisir le mot de passe pour revenir.', ok: 'Déconnecter', danger: true });
  if (!ok) return;
  try { await api('DELETE', `/api/devices/${li.dataset.id}`); toast(`${name} déconnecté`, 'ok'); loadSecurity(); } catch (err) { toast(err.message, 'err'); }
});
$('#devKickAll').addEventListener('click', async () => {
  const ok = await ask({ title: 'Déconnecter tous les autres appareils ?', text: 'Seul cet appareil restera connecté. Les autres devront saisir le mot de passe.', ok: 'Déconnecter', danger: true });
  if (!ok) return;
  try { const r = await api('DELETE', '/api/devices'); toast(`${r.count} appareil${r.count > 1 ? 's' : ''} déconnecté${r.count > 1 ? 's' : ''}`, 'ok'); loadSecurity(); } catch (err) { toast(err.message, 'err'); }
});
function renderKeys(list) {
  $('#keyList').innerHTML = list.map((k) => `<li data-id="${esc(k.id)}"><span class="dl-ic">${I.lock}</span>
    <span class="dl-body"><strong>${esc(k.name)} <span class="tagb out">${esc(k.scopeLabel)}</span></strong>
    <span class="muted-txt">pk_${esc(k.id)}_…, créée ${fmtDate(k.created)} par ${esc(k.by || '?')}, ${k.last ? `utilisée ${fmtDate(k.last)}` : 'jamais utilisée'}, ${k.exp ? (k.exp < Date.now() ? 'expirée' : `expire le ${new Date(k.exp).toLocaleDateString('fr-FR')}`) : 'sans expiration'}</span></span>
    <button class="btn outline sm danger-txt" data-key="del">Révoquer</button></li>`).join('');
  $('#keyEmpty').hidden = list.length > 0;
}
$('#keyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('POST', '/api/keys', { name: $('#keyName').value, scope: $('#keyScope').value, days: Number($('#keyDays').value) });
    $('#keySecret').value = r.secret;
    $('#keyHow').textContent = `Exemple : curl -H "Authorization: Bearer ${r.secret.slice(0, 12)}…" ${location.origin}/api/clips${r.key.scope === 'clip' ? ' -d \'{"text":"Bonjour"}\' -H "content-type: application/json"' : ''}`;
    $('#keyNew').hidden = false;
    $('#keyName').value = '';
    loadSecurity();
  } catch (err) { toast(err.message, 'err'); }
});
$('#keyCopy').addEventListener('click', async () => {
  const ok = await copyText($('#keySecret').value);
  $('#keyCopy').textContent = ok ? 'Copié ✓' : 'Échec';
  setTimeout(() => { $('#keyCopy').textContent = 'Copier'; }, 1500);
});
$('#keyList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-key]');
  if (!b) return;
  const li = b.closest('li');
  const name = li.querySelector('strong').firstChild.textContent.trim();
  const ok = await ask({ title: `Révoquer la clé « ${name} » ?`, text: 'Les scripts qui l\'utilisent ne fonctionneront plus. Cette action est définitive.', ok: 'Révoquer', danger: true });
  if (!ok) return;
  try { await api('DELETE', `/api/keys/${li.dataset.id}`); toast('Clé révoquée', 'ok'); $('#keyNew').hidden = true; loadSecurity(); } catch (err) { toast(err.message, 'err'); }
});

// ---------- Google Drive ----------
let driveState = null;
let drvEditing = false;
async function loadDrive() { try { renderDrive(await api('GET', '/api/drive')); } catch (err) { toast(err.message, 'err'); } }
function renderDrive(d) {
  const prev = driveState;
  driveState = d;
  const step = d.connected ? 'on' : d.configured && !drvEditing ? 'connect' : 'config';
  $('#drvConfig').hidden = step !== 'config';
  $('#drvConnect').hidden = step !== 'connect';
  $('#drvOn').hidden = step !== 'on';
  $('#drvBadge').hidden = !d.connected;
  $('#drvBadge').textContent = 'Connecté';
  $('#drvSub').textContent = d.connected ? 'Les fichiers envoyés vont dans le dossier « Partage » de votre Drive, avec les mêmes sous-dossiers.' : 'Copiez des fichiers du serveur sur votre Drive (15 Go offerts par Google).';
  $('#drvIdShort').textContent = d.clientId;
  $('#drvWeb').hidden = !d.web;
  $('#drvRedirect').value = d.redirectUri || '';
  $('#drvCode').hidden = !d.pending;
  if (d.pending) {
    $('#drvUserCode').textContent = d.pending.userCode;
    $('#drvUrl').href = d.pending.url;
    $('#drvUrl').textContent = d.pending.url.replace(/^https?:\/\/(www\.)?/, '');
    $('#drvGo').textContent = 'Nouveau code';
  } else $('#drvGo').textContent = 'Connecter mon compte Google';
  if (prev?.pending && !d.pending && !d.connected) toast('Connexion Google annulée ou expirée : demandez un nouveau code', 'err');
  if (!prev?.connected && d.connected && prev) toast(`Google Drive connecté${d.email ? ` : ${d.email}` : ''}`, 'ok');
  $('#drvWho').textContent = d.name ? `${d.name} (${d.email})` : d.email || 'Compte Google';
  const q = d.quota;
  $('#drvQuota').textContent = q && q.limit ? `${fmtSize(Math.max(0, q.limit - q.usage))} libres sur ${fmtSize(q.limit)}` : q ? `${fmtSize(q.usage)} utilisés` : '';
  const pb = d.connected ? d.problem : null;
  $('#drvProblem').hidden = !pb;
  if (pb) {
    $('#drvProblemTxt').textContent = pb.code === 'api-disabled'
      ? `${pb.msg} Ouvrez la page ci-dessous avec le compte qui a créé le projet, cliquez sur « Activer », attendez une minute, puis « Réessayer ». Sans cela, rien ne peut être envoyé sur le Drive.`
      : `Google refuse la lecture du Drive : ${pb.msg}`;
    $('#drvProblemFix').hidden = !pb.url;
    if (pb.url) $('#drvProblemFix').href = pb.url;
  }
  renderDriveSpace(d);
  $('#drvAuto').setAttribute('aria-checked', String(!!d.auto));
  const jobs = d.jobs || [];
  $('#drvJobs').hidden = !jobs.length;
  const LBL = { queued: 'en attente', sending: 'envoi', done: 'envoyé', error: 'échec', cancelled: 'annulé' };
  $('#drvJobList').innerHTML = jobs.slice().reverse().map((j) => `<li><span class="dot${j.state === 'error' ? ' err' : j.state === 'done' ? '' : ' off'}"></span>
    <span class="dl-body"><strong>${esc(j.rel)}</strong><span class="muted-txt">${LBL[j.state]}${j.state === 'sending' && j.size ? `, ${Math.floor((j.sent / j.size) * 100)} % de ${fmtSize(j.size)}` : j.size ? `, ${fmtSize(j.size)}` : ''}${j.error ? ` : ${esc(j.error)}` : ''}</span></span></li>`).join('');
  // fin d'un lot d'envois : un seul message
  const busy = jobs.some((j) => j.state === 'queued' || j.state === 'sending');
  const wasBusy = prev?.jobs?.some((j) => j.state === 'queued' || j.state === 'sending');
  if (wasBusy && !busy) {
    const err = jobs.filter((j) => j.state === 'error').length;
    toast(err ? `Google Drive : ${err} envoi${err > 1 ? 's' : ''} en échec (Réglages, Stockage)` : 'Envoi sur Google Drive terminé', err ? 'err' : 'ok');
  }
}
$('#drvRetry').addEventListener('click', async () => {
  const b = $('#drvRetry');
  b.disabled = true;
  try {
    const d = await api('GET', '/api/drive?refresh=1');
    renderDrive(d);
    toast(d.problem ? 'Google refuse toujours : l\'activation peut prendre quelques minutes' : 'Google Drive répond', d.problem ? 'err' : 'ok');
  } catch (e) { toast(e.message, 'err'); } finally { b.disabled = false; }
});
$('#drvConfig').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const d = await api('PUT', '/api/drive/config', { clientId: $('#drvId').value.trim(), clientSecret: $('#drvSecret').value.trim() });
    $('#drvSecret').value = '';
    drvEditing = false;
    renderDrive(d);
    toast('Identifiants Google enregistrés', 'ok');
  } catch (err) { toast(err.message, 'err'); }
});
$('#drvGo').addEventListener('click', async () => {
  $('#drvGo').disabled = true;
  try {
    const d = await api('POST', '/api/drive/connect', {});
    if (d.authUrl) { location.href = d.authUrl; return; } // client Web : page de Google, puis retour sur Partage
    renderDrive(d);
  } catch (err) { toast(err.message, 'err'); } finally { $('#drvGo').disabled = false; }
});
$('#drvRedirectCopy').addEventListener('click', async () => {
  const ok = await copyText($('#drvRedirect').value);
  $('#drvRedirectCopy').textContent = ok ? 'Copié ✓' : 'Échec';
  setTimeout(() => { $('#drvRedirectCopy').textContent = 'Copier'; }, 1500);
});
$('#drvEdit').addEventListener('click', () => { drvEditing = true; renderDrive(driveState); $('#drvId').focus(); });
$('#drvAuto').addEventListener('click', async () => {
  try { renderDrive(await api('PUT', '/api/drive/settings', { auto: !driveState.auto })); } catch (err) { toast(err.message, 'err'); }
});
$('#drvClear').addEventListener('click', async () => { try { renderDrive(await api('DELETE', '/api/drive/jobs')); } catch (err) { toast(err.message, 'err'); } });
$('#drvOff').addEventListener('click', async () => {
  const ok = await ask({ title: 'Déconnecter Google Drive ?', text: 'Partage n\'enverra plus rien sur le Drive. Les fichiers déjà copiés y restent. Les identifiants sont gardés pour vous reconnecter plus tard.', ok: 'Déconnecter', danger: true });
  if (!ok) return;
  try { renderDrive(await api('DELETE', '/api/drive')); toast('Google Drive déconnecté', 'ok'); } catch (err) { toast(err.message, 'err'); }
});
async function sendToDrive(rels) {
  try {
    const r = await api('POST', '/api/drive/send', { paths: rels });
    toast(`${r.count} fichier${r.count > 1 ? 's' : ''} en cours d'envoi sur Google Drive`, 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

// ---------- stockage : ce qui prend de la place ----------
const ST_KINDS = [['video', 'Vidéos', 'var(--purple)'], ['image', 'Photos', 'var(--green)'], ['archive', 'Archives et images disque', 'var(--orange)'], ['doc', 'Documents', 'oklch(.6 .14 240)'], ['audio', 'Audio', 'oklch(.66 .15 350)'], ['other', 'Autres fichiers', 'oklch(.72 .09 110)']];
let storageData = null;
async function openStorage() {
  closePops();
  $('#stdSub').textContent = 'Calcul en cours…';
  $('#stdList').innerHTML = '';
  $('#stdBar').style.background = '';
  $('#stdLegend').innerHTML = '';
  if (!$('#storageDlg').open) $('#storageDlg').showModal();
  try { storageData = await api('GET', '/api/storage'); } catch (err) { $('#stdSub').textContent = err.message; return; }
  drawStorage();
}
function drawStorage() {
  const d = storageData;
  const s = d.stats || lastStats;
  const total = s?.total || d.used || 1;
  let at = 0;
  const stops = [];
  for (const [k, , color] of ST_KINDS) {
    const v = d.kinds[k] || 0;
    if (!v) continue;
    const w = (v / total) * 100;
    stops.push(`${color} ${at.toFixed(2)}% ${(at + w).toFixed(2)}%`);
    at += w;
  }
  const outside = s ? Math.max(0, s.total - s.free - d.used) : 0;
  if (outside) {
    const w = (outside / total) * 100;
    stops.push(`var(--label-3) ${at.toFixed(2)}% ${(at + w).toFixed(2)}%`);
    at += w;
  }
  stops.push(`transparent ${at.toFixed(2)}% 100%`);
  $('#stdBar').style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
  $('#stdSub').textContent = `${fmtSize(d.used)} dans ${d.files.toLocaleString('fr-FR')} fichier${d.files > 1 ? 's' : ''}${s ? `, ${fmtSize(s.free)} libres sur ${fmtSize(s.total)}` : ''}`;
  $('#stdLegend').innerHTML = ST_KINDS.filter(([k]) => d.kinds[k]).map(([k, label, color]) => `<span><i style="background:${color}"></i>${label}<em>${fmtSize(d.kinds[k])}</em></span>`).join('')
    + (outside ? `<span><i style="background:var(--label-3)"></i>Hors Partage (système, autres)<em>${fmtSize(outside)}</em></span>` : '')
    + (s ? `<span><i style="box-shadow:inset 0 0 0 1px var(--sep)"></i>Libre<em>${fmtSize(s.free)}</em></span>` : '');
  const max = d.top[0]?.size || 1;
  $('#stdList').innerHTML = d.top.length ? d.top.map((f, i) => {
    const name = f.path.split('/').pop();
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    return `<li data-i="${i}">${iconHtml({ name, dir: false, size: f.size, mtime: f.mtime }, f.path, false)}
      <div class="st-body"><span class="st-name" title="${esc(f.path)}">${esc(name)}</span>
        <span class="st-meta"><b>${fmtSize(f.size)}</b><button type="button" class="st-loc" data-st="go" title="Ouvrir le dossier">${I.dir}${esc(dir ? `/${dir}` : 'Racine')}</button><span>${fmtDate(f.mtime)}</span></span>
        <span class="st-mini"><i style="width:${Math.max(1, (f.size / max) * 100).toFixed(1)}%"></i></span></div>
      ${kindOf(name) ? `<button type="button" class="ib" data-st="view" title="Aperçu" aria-label="Aperçu de ${esc(name)}">${I.eye}</button>` : '<span class="ib-sp"></span>'}
      <button type="button" class="ib del" data-st="del" title="Supprimer" aria-label="Supprimer ${esc(name)}">${I.del}</button></li>`;
  }).join('') : '<li class="placeholder">Aucun fichier sur le serveur.</li>';
}
$('#stdList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-st]');
  if (!b) return;
  const f = storageData.top[Number(b.closest('li').dataset.i)];
  if (!f) return;
  const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
  if (b.dataset.st === 'go') { $('#storageDlg').close(); setSection('files'); if (dir !== cwd) go(dir); return; }
  if (b.dataset.st === 'view') {
    $('#storageDlg').close();
    setSection('files');
    if (dir !== cwd) { go(dir); await new Promise((r) => setTimeout(r, 400)); }
    const ent = entries.find((x) => x.name === f.path.split('/').pop());
    if (ent) openViewer(ent);
    return;
  }
  if (b.dataset.st === 'del') {
    const ok = await ask({ title: `Supprimer « ${f.path.split('/').pop()} » ?`, text: `${fmtSize(f.size)} seront libérés. Cette suppression est définitive sur le serveur.${driveState?.connected ? ' Une copie déjà envoyée sur Google Drive y reste.' : ''}`, ok: 'Supprimer', danger: true });
    if (!ok) return;
    try {
      await api('POST', '/api/delete', { paths: [f.path] });
      toast(`${fmtSize(f.size)} libérés`, 'ok');
      openStorage();
    } catch (err) { toast(err.message, 'err'); }
  }
});
$('#disk').addEventListener('click', openStorage);
$('#storageOpen').addEventListener('click', openStorage);

// ---------- QR code ----------
function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

let addresses = [];
function openQr() {
  const here = location.origin;
  const list = [...addresses];
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  if (!local && !list.some((a) => a.url === here)) list.unshift({ label: 'Cette adresse', url: here });
  if (!list.length) list.push({ label: 'Cette adresse', url: here });
  // un seul menu déroulant pour toutes les adresses (internet, Tailscale, réseau local…)
  const sel = $('#qrAddrs');
  sel.innerHTML = list.map((a, i) => `<option value="${i}">${esc(a.label)} — ${esc(a.url.replace(/^https?:\/\//, ''))}</option>`).join('');
  sel.closest('label').hidden = list.length < 2;
  const pick = (i) => {
    const url = list[i].url + (location.hash || '');
    $('#qrBox').innerHTML = qrSvg(url);
    $('#qrUrl').value = url;
    sel.value = String(i);
  };
  sel.onchange = () => pick(Number(sel.value));
  pick(Math.max(0, list.findIndex((a) => a.url === here)));
  $('#qrDlg').showModal();
}
$('#qrBtn').addEventListener('click', openQr);
$('#qrCopy').addEventListener('click', async () => {
  const ok = await copyText($('#qrUrl').value);
  toast(ok ? 'Adresse copiée' : 'Copie impossible', ok ? 'ok' : 'err');
});

// ---------- liens de partage publics ----------
let sharesList = [];
let shTarget = null;
let shShown = null;
let publicUrl = null;
const linkBase = () => publicUrl || location.origin;
const shareUrl = (s) => (s.code ? `${linkBase()}/${s.code}` : `${linkBase()}/s/${s.id}`);
const shareName = (s) => s.title || ((s.count || 1) > 1 ? `${s.count} éléments` : s.path.split('/').pop());
function renderShareScope() {
  $('#shScope').innerHTML = publicUrl
    ? 'Un <b>lien court</b> que toute personne peut ouvrir <b>depuis internet</b>, sans compte. Ajoutez un mot de passe pour en limiter l\'accès.'
    : 'Un <b>lien court</b> que toute personne qui peut joindre ce serveur (réseau local, VPN) peut ouvrir, sans compte. Ajoutez un mot de passe pour en limiter l\'accès.';
}

function segValue(id) { return Number($(id).querySelector('.on')?.dataset.v || 0); }
for (const seg of document.querySelectorAll('#shExp, #shMax')) {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    for (const x of seg.children) x.classList.toggle('on', x === b);
  });
}

function openShare(rels) {
  shTarget = { rels };
  $('#shTitle').textContent = rels.length === 1 ? `Partager « ${rels[0].split('/').pop()} »` : `Partager ${rels.length} éléments`;
  $('#shNameField').hidden = rels.length < 2;
  $('#shName').value = '';
  $('#shPw').value = '';
  const d = shareDefaults();
  for (const [id, v] of [['#shExp', d.exp], ['#shMax', d.max]]) for (const x of $(id).children) x.classList.toggle('on', Number(x.dataset.v) === v);
  $('#shPw').placeholder = d.pw ? 'Conseillé : choisissez un mot de passe' : 'Aucun : le lien suffit';
  $('#shOptions').hidden = false;
  $('#shResult').hidden = true;
  $('#shareDlg').showModal();
}
function shareInfo(s) {
  const bits = [];
  if (s.state === 'expired') bits.push('Expiré');
  else if (s.state === 'exhausted') bits.push('Limite atteinte');
  else bits.push(s.expiresAt ? `Expire ${fmtUntil(s.expiresAt)}` : 'Sans expiration');
  bits.push(s.maxDownloads ? `${s.downloads}/${s.maxDownloads} téléchargement${s.maxDownloads > 1 ? 's' : ''}` : `${s.downloads} téléchargement${s.downloads > 1 ? 's' : ''}`);
  return bits.join(' · ');
}
function fmtUntil(t) {
  const d = t - Date.now();
  if (d <= 0) return 'maintenant';
  if (d < 3600e3) return `dans ${Math.max(1, Math.round(d / 60e3))} min`;
  if (d < 86400e3) return `dans ${Math.round(d / 3600e3)} h`;
  return `le ${dtf.format(t)}`;
}
function showShareResult(s) {
  shShown = s;
  const url = shareUrl(s);
  $('#shTitle').textContent = `Lien public · ${shareName(s)}`;
  $('#shOptions').hidden = true;
  $('#shResult').hidden = false;
  $('#shUrl').value = url;
  $('#shCode').textContent = s.code || '';
  $('#shCode').hidden = !s.code;
  $('#shQr').innerHTML = qrSvg(url);
  const what = (s.count || 1) > 1 ? `${s.count} éléments (un par un ou en ZIP)` : s.dir ? 'Dossier (téléchargé en ZIP)' : fmtSize(s.size);
  $('#shInfo').textContent = `${what} · ${shareInfo(s)}${s.locked ? ' · protégé par mot de passe' : ''}`;
  $('#shOpen').href = url;
  $('#shNative').hidden = !navigator.share;
  if (!$('#shareDlg').open) $('#shareDlg').showModal();
}
$('#shCreate').addEventListener('click', async () => {
  const b = $('#shCreate');
  b.disabled = true;
  try {
    const r = await api('POST', '/api/shares', {
      paths: shTarget.rels, expiresIn: segValue('#shExp'), maxDownloads: segValue('#shMax'),
      password: $('#shPw').value, title: $('#shName').value,
    });
    $('#shPw').value = '';
    showShareResult(r.share);
    const ok = await copyText(shareUrl(r.share));
    toast(ok ? 'Lien créé et copié' : 'Lien créé', 'ok');
  } catch (e) { toast(e.message, 'err'); } finally { b.disabled = false; }
});
$('#shCopy').addEventListener('click', async () => {
  const ok = await copyText($('#shUrl').value);
  $('#shCopy').textContent = ok ? 'Copié ✓' : 'Échec';
  setTimeout(() => { $('#shCopy').textContent = 'Copier'; }, 1500);
});
$('#shNative').addEventListener('click', () => {
  navigator.share({ title: shareName(shShown), url: $('#shUrl').value }).catch(() => {});
});
$('#shRevoke').addEventListener('click', async () => {
  try { await api('DELETE', `/api/shares/${shShown.id}`); $('#shareDlg').close(); toast('Lien désactivé', 'ok'); } catch (e) { toast(e.message, 'err'); }
});
$('#shUrl').addEventListener('focus', (e) => e.target.select());

const STATE_LABEL = { active: 'Actif', expired: 'Expiré', exhausted: 'Limite atteinte' };
function renderShares() {
  const ul = $('#llist');
  ul.innerHTML = sharesList.map((s) => {
    const multi = (s.count || 1) > 1;
    const name = shareName(s);
    const x = extOf(s.path.split('/').pop());
    const icon = s.dir || multi ? `<span class="ico dir sm">${I.dir}</span>` : `<span class="ico sm ${EXTMAP[x] || ''}">${esc(x.slice(0, 4) || '—')}</span>`;
    const where = multi ? s.paths.map((p) => p.split('/').pop()).join(', ') : `/${s.path}`;
    return `<li class="litem" data-id="${esc(s.id)}" data-st="${s.state}">${icon}
      <div class="tbody"><div class="trow"><span class="tname" title="${esc(where)}">${esc(name)}</span><span class="badge">${STATE_LABEL[s.state]}</span>${s.locked ? '<span class="badge lockb" title="Protégé par mot de passe">🔒</span>' : ''}</div>
      <div class="tsub"><b class="lcode">${esc(s.code || '')}</b> · ${esc(where)} · par ${esc(s.by)}</div><div class="tmeta">${esc(shareInfo(s))}</div></div>
      <div class="tbtns">
        <button class="ib" data-l="copy" title="Copier le lien" aria-label="Copier le lien">${I.copy}</button>
        <button class="ib" data-l="qr" title="QR code" aria-label="QR code">${I.qr}</button>
        <button class="ib" data-l="pw" title="${s.locked ? 'Changer ou retirer le mot de passe' : 'Protéger par mot de passe'}" aria-label="Mot de passe">${I.lock}</button>
        <button class="ib del" data-l="del" title="Désactiver" aria-label="Désactiver">${I.del}</button>
      </div></li>`;
  }).join('');
  $('#linksEmpty').hidden = sharesList.length > 0;
  const act = sharesList.filter((s) => s.state === 'active').length;
  $('#linksSub').textContent = sharesList.length ? `${act} actif${act > 1 ? 's' : ''} sur ${sharesList.length}` : 'Aucun';
  renderCounts();
}
$('#llist').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-l]');
  if (!b) return;
  const s = sharesList.find((x) => x.id === b.closest('li').dataset.id);
  if (!s) return;
  if (b.dataset.l === 'copy') { const ok = await copyText(shareUrl(s)); toast(ok ? 'Lien copié' : 'Copie impossible', ok ? 'ok' : 'err'); }
  if (b.dataset.l === 'qr') showShareResult(s);
  if (b.dataset.l === 'pw') {
    const pw = await ask({
      title: s.locked ? 'Changer le mot de passe' : 'Protéger par mot de passe',
      text: s.locked ? `Nouveau mot de passe pour /${s.code}. Laissez vide et validez pour retirer la protection.` : `Les personnes qui ouvrent /${s.code} devront saisir ce mot de passe.`,
      value: '', ok: 'Enregistrer',
    });
    if (pw === null && !s.locked) return;
    try {
      await api('POST', `/api/shares/${s.id}/password`, { password: pw || '' });
      toast(pw ? 'Lien protégé par mot de passe' : 'Mot de passe retiré', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  }
  if (b.dataset.l === 'del') {
    try { await api('DELETE', `/api/shares/${s.id}`); toast('Lien désactivé', 'ok'); } catch (err) { toast(err.message, 'err'); }
  }
});

// ---------- notes partagées (créées depuis cet appareil) ----------
// Les clés d'édition restent dans ce navigateur (même stockage que la page publique de la note).
const nkeys = {
  all() { try { return JSON.parse(localStorage.getItem('partage.notes') || '{}'); } catch { return {}; } },
  set(code, key) { try { const a = this.all(); a[code] = key; localStorage.setItem('partage.notes', JSON.stringify(a)); } catch { /* indisponible */ } },
  del(code) { try { const a = this.all(); delete a[code]; localStorage.setItem('partage.notes', JSON.stringify(a)); } catch { /* indisponible */ } },
};
const myNotes = {};
const noteEditUrl = (code) => `${linkBase()}/${code}#k=${nkeys.all()[code]}`;
async function refreshNote(code) {
  const key = nkeys.all()[code];
  if (!key) return;
  try {
    const r = await fetch(`/${code}/data`, { headers: { 'x-note-key': key } });
    if (r.status === 404 || r.status === 410) { nkeys.del(code); delete myNotes[code]; return renderNotes(); }
    const d = await r.json();
    if (!r.ok) return;
    if (!d.canEdit) { nkeys.del(code); delete myNotes[code]; } else myNotes[code] = d.note;
    renderNotes();
  } catch { /* réseau */ }
}
async function loadMyNotes() {
  await Promise.all(Object.keys(nkeys.all()).map(refreshNote));
  renderNotes();
}
async function createNote(body) {
  const r = await api('POST', '/api/notes', body);
  nkeys.set(r.note.code, r.key);
  myNotes[r.note.code] = r.note;
  renderNotes();
  return r.note;
}
function renderNotes() {
  const all = Object.values(myNotes).sort((a, b) => b.updatedAt - a.updatedAt);
  const wt = noteFilter ? noteFilter.values('t') : [];
  const ws = noteFilter ? noteFilter.values('s') : [];
  const list = all.filter((n) => (!wt.length || wt.some((x) => tagsOf(`n:${n.code}`).includes(x)))
    && (!ws.length || ws.includes(n.locked ? 'locked' : 'open')));
  $('#nlist').innerHTML = list.map((n) => {
    const imgs = (n.text.match(/!\[[^\]\n]{0,120}\]\(img:[A-Za-z0-9_-]{8,40}\.(?:png|jpg|gif|webp)\)/g) || []).length;
    const preview = n.text.replace(/!\[[^\]\n]{0,120}\]\(img:[^)\s]+\)/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 160);
    return `<li class="citem nitem" data-code="${esc(n.code)}">
      <div class="trow"><span class="tname">${esc(n.title || 'Note sans titre')}</span>${/\{\{\s*[A-Za-z_]\w*\s*\}\}|^```/m.test(n.text) ? '<span class="tagb">Procédure</span>' : ''}${n.locked ? `<span class="tagb" title="Protégée par mot de passe">${I.lock}Mot de passe</span>` : ''}${tagLine(tagsOf(`n:${n.code}`))}</div>
      <div class="ctext nprev">${esc(preview) || '<span class="muted">Vide</span>'}</div>
      <div class="cmeta"><span><b class="lcode">${esc(n.code)}</b> · modifiée ${fmtDate(n.updatedAt)}${imgs ? ` · ${imgs} image${imgs > 1 ? 's' : ''}` : ''}</span>
        <span class="cbtns"><a class="btn outline sm" href="${esc(noteEditUrl(n.code))}" target="_blank" rel="noopener">${I.edit}<span>Modifier</span></a>
        <a class="btn outline sm" href="/${esc(n.code)}#pdf" target="_blank" rel="noopener" title="Télécharger la note en PDF">${I.dl}<span>PDF</span></a>
        <button class="btn outline sm" data-n="copy">${I.copy}<span>Lien</span></button>
        <button class="btn outline sm" data-n="tags">${I.tag}<span>Étiquettes</span></button>
        <button class="ib del" data-n="del" title="Supprimer" aria-label="Supprimer">${I.del}</button></span></div></li>`;
  }).join('');
  $('#notesEmpty').hidden = list.length > 0;
  $('#notesEmpty').textContent = all.length ? 'Aucune note ne correspond au filtre.' : 'Aucune note créée depuis cet appareil.';
  renderCounts();
}
$('#noteNew').addEventListener('click', async () => {
  // la fenêtre est ouverte tout de suite (sinon le navigateur la bloque), puis dirigée vers la note
  const w = window.open('about:blank', '_blank');
  try {
    const n = await createNote({ title: '', text: '' });
    if (w) w.location.href = noteEditUrl(n.code);
    else toast(`Note /${n.code} créée : ouvrez-la depuis la liste`, 'ok');
  } catch (err) { if (w) w.close(); toast(err.message, 'err'); }
});
$('#nlist').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-n]');
  if (!b) return;
  const code = b.closest('li').dataset.code;
  if (b.dataset.n === 'copy') { const ok = await copyText(`${linkBase()}/${code}`); toast(ok ? `Lien de lecture copié : /${code}` : 'Copie impossible', ok ? 'ok' : 'err'); }
  if (b.dataset.n === 'tags') openTags(`n:${code}`, myNotes[code]?.title || `Note /${code}`);
  if (b.dataset.n === 'del') {
    const ok = await ask({ title: 'Supprimer la note ?', text: `Le lien /${code} ne fonctionnera plus.`, ok: 'Supprimer', danger: true });
    if (!ok) return;
    const r = await fetch(`/${code}`, { method: 'DELETE', headers: { 'x-note-key': nkeys.all()[code] } });
    if (r.ok) { delete myNotes[code]; nkeys.del(code); renderNotes(); toast('Note supprimée', 'ok'); } else toast('Suppression impossible', 'err');
  }
});

// ---------- presse-papiers partagé ----------
let clipsList = [];
const linkify = (h) => h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)"'»]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
// un texte adressé à un autre appareil n'est montré qu'à lui et à son auteur
const clipForMe = (c) => !c.to || c.to === myName() || c.by === myName();
const revealed = new Map(); // id → texte déverrouillé ou affiché
function untilText(c) {
  const s = Math.max(0, Math.round((c.until - Date.now()) / 1000));
  return s >= 60 ? `effacé dans ${Math.ceil(s / 60)} min` : `effacé dans ${s} s`;
}
function renderClips() {
  const ul = $('#clist');
  const list = clipsList.filter(clipForMe);
  ul.innerHTML = list.map((c) => {
    const shown = c.secret ? revealed.get(c.id) : c.text;
    const body = shown != null ? shown : c.locked ? '••••••••••••' : '•'.repeat(Math.min(24, Math.max(8, c.text.length)));
    const long = shown != null && (shown.length > 360 || shown.split('\n').length > 7);
    const mono = shown != null && /^[^\s]+$/.test(shown.trim()) && shown.length < 200;
    const badges = [
      c.to ? `<span class="tagb out">${c.by === myName() ? `pour ${esc(c.to)}` : 'pour vous'}</span>` : '',
      c.secret ? `<span class="tagb">${I.lock}Secret${c.locked ? ', mot de passe' : ''}</span>` : '',
      c.until ? `<span class="until" data-until="${c.until}">${untilText(c)}</span>` : '',
    ].join('');
    const copies = (c.copies || []).filter((x) => x.by !== c.by);
    const copied = copies.length ? `<span class="copied" title="${esc(copies.map((x) => `${x.by}, ${tf.format(x.t)}`).join('\n'))}">${I.check}Copié par ${esc(copies.map((x) => x.by === myName() ? 'vous' : x.by).join(', '))}</span>` : '';
    const eyeBtn = c.secret ? `<button class="btn outline sm" data-c="reveal">${shown != null ? I.eyeOff : I.eye}<span>${shown != null ? 'Masquer' : 'Afficher'}</span></button>` : '';
    return `<li class="citem${c.fresh ? ' new' : ''}${long ? ' long' : ''}" data-id="${esc(c.id)}">
      <div class="ctext${shown == null ? ' masked' : mono ? ' mono' : ''}">${shown != null ? linkify(esc(body)) : esc(body)}</div>
      ${long ? '<button class="link cmore" data-c="more">Afficher tout</button>' : ''}
      <div class="cmeta"><span><b>${esc(c.by)}</b><span>${fmtDate(c.t)}</span>${badges}${copied}</span>
        <span class="cbtns">${eyeBtn}${c.secret ? '' : '<button class="btn outline sm" data-c="note" title="En faire une note partageable par lien">' + I.note + '<span>Note</span></button>'}<button class="btn outline sm" data-c="copy">${I.copy}<span>Copier</span></button>
        <button class="ib del" data-c="del" title="Supprimer" aria-label="Supprimer">${I.del}</button></span></div></li>`;
  }).join('');
  for (const c of clipsList) c.fresh = false;
  $('#clipEmpty').hidden = list.length > 0;
  $('#clearClips').hidden = clipsList.length === 0;
  $('#clipCount').textContent = list.length ? `${list.length} texte${list.length > 1 ? 's' : ''}` : '';
  renderCounts();
}
// compte à rebours des secrets, sans tout redessiner
setInterval(() => {
  for (const el of document.querySelectorAll('#clist [data-until]')) {
    const c = clipsList.find((x) => x.id === el.closest('li').dataset.id);
    if (c) el.textContent = untilText(c);
  }
}, 1000);
async function clipText(c) {
  if (!c.secret) return c.text;
  if (revealed.has(c.id)) return revealed.get(c.id);
  if (!c.locked) return c.text;
  const pw = await ask({ title: 'Texte protégé', text: `Saisissez le mot de passe choisi par ${c.by} pour afficher ce texte.`, value: '', ok: 'Afficher', type: 'password' });
  if (!pw) return null;
  try {
    const r = await api('POST', `/api/clips/${c.id}/reveal`, { password: pw });
    revealed.set(c.id, r.text);
    return r.text;
  } catch (err) { toast(err.message, 'err'); return null; }
}
let clipSecret = false;
function setClipSecret(on) {
  clipSecret = on;
  $('#clipSecret').setAttribute('aria-checked', String(on));
  $('#secretBox').hidden = !on;
  $('#secretHint').textContent = `Masqué sur les autres écrans, effacé partout ${ttlLabel(secretTtl())} après l'envoi.`;
  if (!on) $('#clipPw').value = '';
}
$('#clipSecret').addEventListener('click', () => setClipSecret(!clipSecret));
$('#clipSecret').closest('label').addEventListener('click', (e) => { if (e.target.tagName === 'SPAN') setClipSecret(!clipSecret); });
async function sendClip(text, opts = {}) {
  if (!text.trim()) return false;
  try { await api('POST', '/api/clips', { text, ...opts }); return true; } catch (e) { toast(e.message, 'err'); return false; }
}
$('#clipForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ta = $('#clipText');
  const to = $('#clipTo').value;
  const opts = { to };
  if (clipSecret) Object.assign(opts, { secret: true, ttlMin: secretTtl(), password: $('#clipPw').value });
  if (await sendClip(ta.value, opts)) {
    ta.value = '';
    autoGrow(ta);
    toast(`${clipSecret ? 'Secret partagé' : 'Partagé'} ${to ? `avec ${to}` : 'sur tous les appareils'}`, 'ok');
    setClipSecret(false);
  }
});
$('#clipText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#clipForm').requestSubmit(); }
});
function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 240)}px`; }
$('#clipText').addEventListener('input', (e) => autoGrow(e.target));
$('#clipPaste').addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (!t) { toast('Le presse-papiers est vide'); return; }
    if (await sendClip(t, { to: $('#clipTo').value })) toast('Collé et partagé', 'ok');
  } catch {
    $('#clipText').focus();
    toast('Accès refusé par le navigateur : utilisez Ctrl+V dans la zone de texte', 'err');
  }
});
$('#clist').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-c]');
  if (!b) return;
  const li = b.closest('li');
  const c = clipsList.find((x) => x.id === li.dataset.id);
  if (!c) return;
  if (b.dataset.c === 'more') { li.classList.toggle('open'); b.textContent = li.classList.contains('open') ? 'Réduire' : 'Afficher tout'; }
  if (b.dataset.c === 'reveal') {
    if (revealed.has(c.id)) revealed.delete(c.id);
    else { const txt = await clipText(c); if (txt == null) return; revealed.set(c.id, txt); }
    renderClips();
    return;
  }
  if (b.dataset.c === 'note') {
    try {
      const n = await createNote({ text: c.text });
      const ok = await copyText(`${linkBase()}/${n.code}`);
      toast(`Note /${n.code} créée${ok ? ' — lien copié' : ''}`, 'ok');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }
  if (b.dataset.c === 'copy') {
    const txt = await clipText(c);
    if (txt == null) return;
    const ok = await copyText(txt);
    if (ok) api('POST', `/api/clips/${c.id}/copied`, {}).catch(() => {});
    const s = b.querySelector('span');
    s.textContent = ok ? 'Copié ✓' : 'Échec';
    b.classList.toggle('done', ok);
    setTimeout(() => { s.textContent = 'Copier'; b.classList.remove('done'); }, 1500);
  }
  if (b.dataset.c === 'del') api('DELETE', `/api/clips/${c.id}`).catch((err) => toast(err.message, 'err'));
});
$('#clearClips').addEventListener('click', async () => {
  const ok = await ask({ title: 'Vider le presse-papiers ?', text: 'Tous les textes partagés seront effacés pour tous les appareils.', ok: 'Tout effacer', danger: true });
  if (ok) api('DELETE', '/api/clips').catch((err) => toast(err.message, 'err'));
});

// coller n'importe où : fichiers → envoi, texte → presse-papiers partagé
document.addEventListener('paste', (e) => {
  const t = e.target;
  if (/^(INPUT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || document.querySelector('dialog[open]')) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}`;
    enqueue(files.map((f, i) => {
      const generic = /^image\.\w+$/i.test(f.name) || !f.name;
      const ext = (f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');
      return { file: f, rel: generic ? `Capture ${stamp}${files.length > 1 ? ` (${i + 1})` : ''}.${ext}` : f.name };
    }));
    return;
  }
  const text = e.clipboardData?.getData('text');
  if (text && text.trim()) {
    e.preventDefault();
    sendClip(text).then((ok) => { if (ok) { setSection('clips'); toast('Ajouté au presse-papiers partagé', 'ok'); } });
  }
});

// ---------- visionneuse ----------
let vList = [];
let vIdx = 0;
const viewer = $('#viewer');
function openViewer(e) {
  vList = visible.filter((x) => !x.dir && kindOf(x.name));
  vIdx = Math.max(0, vList.indexOf(e));
  viewer.hidden = false;
  document.body.classList.add('noscroll');
  showViewer();
}
function closeViewer() {
  viewer.hidden = true;
  $('#vStage').innerHTML = '';
  document.body.classList.remove('noscroll');
}
async function showViewer() {
  const e = vList[vIdx];
  if (!e) return closeViewer();
  const rel = join(cwd, e.name);
  const src = fileUrl(rel, true);
  const k = kindOf(e.name);
  $('#vName').textContent = e.name;
  $('#vMeta').textContent = `${vList.length > 1 ? `${vIdx + 1} sur ${vList.length} · ` : ''}${fmtSize(e.size)} · ${fmtDate(e.mtime)}`;
  $('#vDl').href = fileUrl(rel);
  $('#vSave').hidden = !(canSaveGallery && isGallery(e.name));
  $('#vPrev').hidden = $('#vNext').hidden = vList.length < 2;
  const stage = $('#vStage');
  stage.dataset.kind = k;
  if (k === 'image') stage.innerHTML = `<img src="${esc(src)}" alt="${esc(e.name)}">`;
  else if (k === 'video') stage.innerHTML = `<video src="${esc(src)}" controls autoplay playsinline></video>`;
  else if (k === 'audio') stage.innerHTML = `<div class="v-audio"><span class="ico aud xl">${esc(extOf(e.name))}</span><strong>${esc(e.name)}</strong><audio src="${esc(src)}" controls autoplay></audio></div>`;
  else if (k === 'pdf') stage.innerHTML = `<iframe src="${esc(src)}" title="${esc(e.name)}"></iframe>`;
  else if (k === 'text') {
    stage.innerHTML = '<pre class="v-text">Chargement…</pre>';
    try {
      const r = await fetch(src, { headers: { range: 'bytes=0-1048575' } });
      const txt = await r.text();
      if (vList[vIdx] !== e) return;
      stage.querySelector('pre').textContent = txt + (e.size > 1048576 ? '\n\n… (aperçu limité au premier Mo, téléchargez le fichier pour tout voir)' : '');
    } catch { stage.querySelector('pre').textContent = 'Impossible de charger le texte.'; }
  }
  const media = stage.querySelector('img, video, audio');
  if (media) {
    media.addEventListener('error', () => {
      stage.innerHTML = `<div class="v-err"><strong>Aperçu impossible</strong><span>Ce format n'est pas lu par le navigateur.</span><a class="btn primary" href="${esc(fileUrl(rel))}" download>Télécharger</a></div>`;
    }, { once: true });
  }
  // précharge les images voisines
  for (const d of [-1, 1]) {
    const n = vList[(vIdx + d + vList.length) % vList.length];
    if (n && kindOf(n.name) === 'image') new Image().src = fileUrl(join(cwd, n.name), true);
  }
}
const vStep = (d) => { if (vList.length > 1) { vIdx = (vIdx + d + vList.length) % vList.length; showViewer(); } };
$('#vClose').addEventListener('click', closeViewer);
$('#vPrev').addEventListener('click', () => vStep(-1));
$('#vNext').addEventListener('click', () => vStep(1));
$('#vSave').addEventListener('click', () => { const e = vList[vIdx]; if (e) saveToGallery([{ ...e, rel: join(cwd, e.name) }]); });
$('#vShare').addEventListener('click', () => { const e = vList[vIdx]; if (e) openShare([join(cwd, e.name)]); });
$('#vStage').addEventListener('click', (e) => { if (e.target.id === 'vStage') closeViewer(); });
document.addEventListener('keydown', (e) => {
  if (viewer.hidden || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') closeViewer();
  if (e.key === 'ArrowLeft') vStep(-1);
  if (e.key === 'ArrowRight') vStep(1);
});
let touchX = null;
viewer.addEventListener('touchstart', (e) => { touchX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
viewer.addEventListener('touchend', (e) => {
  if (touchX === null || $('#vStage').dataset.kind !== 'image') return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 60) vStep(dx < 0 ? 1 : -1);
  touchX = null;
});

// ---------- démarrage ----------
$('#host').textContent = location.host;
setWho();
// retour de la page de connexion Google (client Web)
{
  const q = new URLSearchParams(location.search);
  if (q.has('drive')) {
    section = 'settings';
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => {
      setRubric('storage');
      toast(q.get('drive') === 'ok' ? 'Google Drive connecté' : q.get('msg') || 'Connexion Google impossible', q.get('drive') === 'ok' ? 'ok' : 'err');
    }, 0);
  }
}
setSection(section);
connect();
// flux muet (réseau changé, mise en veille, proxy qui coupe sans prévenir) : relancé ; coupure longue : bandeau
function renderOffline() {
  const sec = Math.round((Date.now() - downSince) / 1000);
  $('#offTxt').textContent = `Aucune réponse depuis ${sec < 90 ? `${sec} s` : `${Math.round(sec / 60)} min`}. Partage réessaie tout seul. Si Internet ou Cloudflare est en panne, passez par le réseau local ou Tailscale (il faudra peut-être vous reconnecter).`;
  const here = location.origin;
  const alt = addresses.filter((a) => a.url !== here && a.label !== 'Internet');
  $('#offAlt').innerHTML = alt.map((a) => `<a class="btn outline sm" href="${esc(a.url)}/">${esc(a.label)} : ${esc(a.url.replace(/^https?:\/\//, ''))}</a>`).join('');
  $('#offline').hidden = false;
}
setInterval(() => {
  if (es && es.readyState === EventSource.OPEN && lastBeat && Date.now() - lastBeat > 50000) { downSince ||= Date.now(); connect(); }
  if (downSince && Date.now() - downSince > 15000) renderOffline();
}, 5000);
addEventListener('online', () => connect());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!es || es.readyState !== EventSource.OPEN || Date.now() - lastBeat > 25000)) connect();
});
$('#offRetry').addEventListener('click', () => { retryN = 0; connect(); });
api('GET', '/api/drive').then(renderDrive, () => {});
loadMyNotes();
load();
// rafraîchit les dates relatives
setInterval(() => { if (!document.hidden) { renderList(); renderClips(); renderShares(); } }, 60000);
