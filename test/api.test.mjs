// Tests de bout en bout : lance une instance isolée (dossiers temporaires, port libre)
// Usage : node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const PW = 'mot-de-passe-test';
let dir;
let port;
let child;
let base;
let cookie = '';

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

async function req(p, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
  const h = { ...headers };
  if (auth && cookie) h.cookie = cookie;
  if (body !== undefined && !(body instanceof Uint8Array)) { h['content-type'] = 'application/json'; body = JSON.stringify(body); }
  const r = await fetch(base + p, { method, headers: h, body, redirect: 'manual' });
  if (raw) return r;
  const txt = await r.text();
  let json = null;
  try { json = JSON.parse(txt); } catch { /* pas du JSON */ }
  return { status: r.status, headers: r.headers, text: txt, json };
}

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'partage-test-'));
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, PORT: String(port), HOST: '127.0.0.1', HTTPS: 'off', TAILSCALE_FUNNEL: 'off',
    SHARE_DIR: path.join(dir, 'storage'), DATA_DIR: path.join(dir, 'data'), AUTH_FILE: path.join(dir, 'auth.json'),
    CERT_DIR: path.join(dir, 'certs'), CHUNK_MB: '1', PARTAGE_CONFIG: path.join(dir, 'aucun.env'), PUBLIC_URL: '',
  };
  execFileSync(process.execPath, [path.join(ROOT, 'server.js'), '--set-password', PW], { env });
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('le serveur ne démarre pas')), 15000);
    child.stdout.on('data', (d) => { if (String(d).includes('Partage prêt')) { clearTimeout(t); res(); } });
    child.on('exit', (c) => rej(new Error(`serveur arrêté (code ${c})`)));
  });
});
after(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await exited; // le serveur enregistre ses données en s'arrêtant
  }
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function upload(name, data, dirRel = '') {
  const init = await req('/api/upload/init', { method: 'POST', body: { dir: dirRel, name, size: data.length, lastModified: 1 } });
  assert.equal(init.status, 200, init.text);
  const { id, chunkSize } = init.json;
  for (let i = 0; i * chunkSize < data.length || (data.length === 0 && i === 0); i++) {
    if (data.length === 0) break;
    const r = await req(`/api/upload/${id}/${i}`, { method: 'PUT', body: data.subarray(i * chunkSize, (i + 1) * chunkSize) });
    assert.equal(r.status, 200, r.text);
  }
  const c = await req(`/api/upload/${id}/complete`, { method: 'POST' });
  assert.equal(c.status, 200, c.text);
  return c.json;
}

test('connexion : refusée sans session, mauvais mot de passe refusé, bon accepté', async () => {
  assert.equal((await req('/api/list', { auth: false })).status, 401);
  assert.equal((await req('/', { auth: false })).status, 302);
  const bad = await req('/login', { method: 'POST', body: { password: 'faux' }, auth: false });
  assert.equal(bad.status, 401);
  const ok = await req('/login', { method: 'POST', body: { password: PW }, auth: false });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/list')).status, 200);
});

test('envoi en morceaux, reprise et téléchargement partiel', async () => {
  const data = crypto.randomBytes(2.5 * 1024 * 1024);
  const init = await req('/api/upload/init', { method: 'POST', body: { dir: '', name: 'gros.bin', size: data.length, lastModified: 1 } });
  const { id, chunkSize } = init.json;
  await req(`/api/upload/${id}/0`, { method: 'PUT', body: data.subarray(0, chunkSize) });
  const again = await req('/api/upload/init', { method: 'POST', body: { dir: '', name: 'gros.bin', size: data.length, lastModified: 1 } });
  assert.deepEqual(again.json.done, [0], 'la reprise connaît le morceau déjà reçu');
  const early = await req(`/api/upload/${id}/complete`, { method: 'POST' });
  assert.equal(early.status, 409);
  for (let i = 1; i * chunkSize < data.length; i++) await req(`/api/upload/${id}/${i}`, { method: 'PUT', body: data.subarray(i * chunkSize, (i + 1) * chunkSize) });
  assert.equal((await req(`/api/upload/${id}/complete`, { method: 'POST' })).status, 200);
  const r = await req('/f/gros.bin', { raw: true, headers: { cookie, range: 'bytes=1000-1999' } });
  assert.equal(r.status, 206);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(data.subarray(1000, 2000)));
  const full = await req('/f/gros.bin', { raw: true, headers: { cookie } });
  assert.ok(Buffer.from(await full.arrayBuffer()).equals(data));
});

test('morceau trop grand refusé, chemins hors du dossier refusés', async () => {
  const init = await req('/api/upload/init', { method: 'POST', body: { dir: '', name: 'petit.txt', size: 10, lastModified: 2 } });
  const big = await req(`/api/upload/${init.json.id}/0`, { method: 'PUT', body: new Uint8Array(50) });
  assert.ok(big.status === 400 || big.status === 413);
  assert.equal((await req('/api/list?path=..%2F..')).status, 400);
  assert.equal((await req('/api/list?path=.partial')).status, 403);
});

test('lien court pour un fichier : code de 4 caractères, insensible à la casse, limite de téléchargements', async () => {
  await upload('photo.txt', Buffer.from('bonjour le monde'));
  const r = await req('/api/shares', { method: 'POST', body: { paths: ['photo.txt'], maxDownloads: 1 } });
  assert.equal(r.status, 200, r.text);
  const { code } = r.json.share;
  assert.match(code, /^[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(r.json.share.pw, undefined, "l'empreinte du mot de passe n'est jamais envoyée");
  const page = await req(`/${code}`, { auth: false });
  assert.equal(page.status, 200);
  assert.match(page.text, /photo\.txt/);
  const lower = await req(`/${code.toLowerCase()}`, { auth: false });
  // un code fait uniquement de chiffres n'a pas de minuscules : pas de redirection à attendre
  assert.equal(lower.status, /[A-Z]/.test(code) ? 301 : 200);
  const dl = await req(`/${code}/dl`, { auth: false });
  assert.equal(dl.text, 'bonjour le monde');
  assert.equal((await req(`/${code}/dl`, { auth: false })).status, 410, 'deuxième téléchargement refusé');
});

test('lien multi-éléments protégé par mot de passe : déverrouillage, ZIP et éléments un par un', async () => {
  await upload('a.txt', Buffer.from('AAA'));
  await upload('b.txt', Buffer.from('BBBB'));
  const r = await req('/api/shares', { method: 'POST', body: { paths: ['a.txt', 'b.txt'], password: 'secret42', title: 'Deux fichiers' } });
  const { code, locked, count } = r.json.share;
  assert.equal(locked, true);
  assert.equal(count, 2);
  assert.equal((await req(`/${code}`, { auth: false })).status, 401);
  assert.equal((await req(`/${code}/dl`, { auth: false })).status, 401);
  assert.equal((await req(`/${code}/unlock`, { method: 'POST', body: { password: 'mauvais' }, auth: false })).status, 401);
  const un = await req(`/${code}/unlock`, { method: 'POST', body: { password: 'secret42' }, auth: false });
  assert.equal(un.status, 200);
  const c = un.headers.get('set-cookie').split(';')[0];
  const page = await req(`/${code}`, { auth: false, headers: { cookie: c } });
  assert.equal(page.status, 200);
  assert.match(page.text, /Deux fichiers/);
  assert.match(page.text, /Tout télécharger/);
  const zip = Buffer.from(await (await req(`/${code}/dl`, { raw: true, auth: false, headers: { cookie: c } })).arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50, 'signature ZIP');
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.equal(zip.readUInt16LE(eocd + 10), 2, 'deux entrées dans le ZIP');
  assert.equal((await req(`/${code}/f/1`, { auth: false, headers: { cookie: c } })).text, 'BBBB');
  // supprimer un des fichiers le retire du lien
  await req('/api/delete', { method: 'POST', body: { paths: ['a.txt'] } });
  const after = await req(`/${code}`, { auth: false, headers: { cookie: c } });
  assert.doesNotMatch(after.text, /a\.txt/);
});

test('notes : lecture publique, modification réservée au créateur, conflit, direct, mot de passe', async () => {
  assert.equal((await req('/api/notes', { method: 'POST', body: { text: 'x' }, auth: false })).status, 401, 'création réservée aux utilisateurs connectés');
  const c = await req('/api/notes', { method: 'POST', body: { title: 'Ma note', text: 'Version 1' } });
  assert.equal(c.status, 200, c.text);
  const { note, key } = c.json;
  const code = note.code;
  const pub = await req(`/${code}/data`, { auth: false });
  assert.equal(pub.json.note.text, 'Version 1');
  assert.equal(pub.json.canEdit, false);
  assert.equal((await req(`/${code}/data`, { auth: false, headers: { 'x-note-key': key } })).json.canEdit, true);
  assert.equal((await req(`/${code}`, { method: 'PUT', body: { text: 'piratée' }, auth: false })).status, 403);
  assert.equal((await req(`/${code}`, { method: 'PUT', body: { text: 'piratée' }, auth: false, headers: { 'x-note-key': 'mauvaise-cle-xxxxxxxxxxxx' } })).status, 403);

  // un lecteur connecté en direct reçoit la modification
  const sse = await fetch(`${base}/${code}/events`);
  const reader = sse.body.getReader();
  const got = (async () => {
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buf += new TextDecoder().decode(value);
      const m = /data: (\{.*\})/.exec(buf);
      if (m) return JSON.parse(m[1]);
    }
  })();
  await new Promise((r) => setTimeout(r, 200));
  const up = await req(`/${code}`, { method: 'PUT', body: { text: 'Version 2', baseVersion: 1 }, auth: false, headers: { 'x-note-key': key } });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.note.version, 2);
  const evt = await got;
  assert.equal(evt.note.text, 'Version 2');
  reader.cancel();

  const stale = await req(`/${code}`, { method: 'PUT', body: { text: 'ancienne', baseVersion: 1 }, auth: false, headers: { 'x-note-key': key } });
  assert.equal(stale.status, 409, 'version périmée refusée');
  assert.equal((await req(`/${code}/raw`, { auth: false })).text, 'Version 2');

  await req(`/${code}`, { method: 'PUT', body: { password: 'pw-note' }, auth: false, headers: { 'x-note-key': key } });
  assert.equal((await req(`/${code}/data`, { auth: false })).status, 401, 'note protégée');
  const un = await req(`/${code}/unlock`, { method: 'POST', body: { password: 'pw-note' }, auth: false });
  assert.equal(un.status, 200);
  assert.equal((await req(`/${code}/data`, { auth: false, headers: { cookie: un.headers.get('set-cookie').split(';')[0] } })).status, 200);

  assert.equal((await req(`/${code}`, { method: 'DELETE', auth: false })).status, 403);
  assert.equal((await req(`/${code}`, { method: 'DELETE', auth: false, headers: { 'x-note-key': key } })).status, 200);
  assert.equal((await req(`/${code}/data`, { auth: false })).status, 404);
});

test('presse-papiers partagé', async () => {
  const r = await req('/api/clips', { method: 'POST', body: { text: 'texte partagé' } });
  assert.equal(r.status, 200);
  assert.equal((await req(`/api/clips/${r.json.clip.id}`, { method: 'DELETE' })).status, 200);
});

test('notes : image collée, servie avec la note, refusée sans la clé ou si ce n\'est pas une image', async () => {
  const c = await req('/api/notes', { method: 'POST', body: { title: 'Avec image', text: '' } });
  const { note, key } = c.json;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
  assert.equal((await req(`/${note.code}/img`, { method: 'POST', body: png, auth: false })).status, 403);
  assert.equal((await req(`/${note.code}/img`, { method: 'POST', body: Buffer.from('<svg onload=alert(1)>'), headers: { 'x-note-key': key }, auth: false })).status, 415);
  const up = await req(`/${note.code}/img`, { method: 'POST', body: png, headers: { 'x-note-key': key, 'content-type': 'image/png' }, auth: false });
  assert.equal(up.status, 200, up.text);
  assert.match(up.json.ref, /^img:[A-Za-z0-9_-]+\.png$/);
  const img = await req(`/${note.code}/img/${up.json.file}`, { raw: true, auth: false });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await req(`/${note.code}/img/inexistant123.png`, { auth: false })).status, 404);
  await req(`/${note.code}`, { method: 'DELETE', headers: { 'x-note-key': key }, auth: false });
});


test('pages : fichiers appelés avec une empreinte de version (contre le cache de Cloudflare)', async () => {
  const login = await req('/login', { auth: false });
  assert.match(login.text, /href="\/style\.css\?v=[a-f0-9]{10}"/);
  const app = await req('/');
  assert.match(app.text, /src="\/app\.js\?v=[a-f0-9]{10}"/);
  assert.match(app.text, /href="\/app\.css\?v=[a-f0-9]{10}"/);
  assert.equal((await req(app.text.match(/\/app\.css\?v=[a-f0-9]{10}/)[0])).status, 200);
});

test('appareils : liste avec IP, déconnexion d\'un seul appareil', async () => {
  const other = await req('/login', { method: 'POST', body: { password: PW }, auth: false, headers: { 'x-user': 'Tablette', 'user-agent': 'Mozilla/5.0 (iPad) Safari/605.1' } });
  const oc = other.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/stats', { headers: { cookie: oc }, auth: false })).status, 200);
  const list = (await req('/api/devices')).json.devices;
  const tab = list.find((d) => d.name === 'Tablette');
  assert.ok(tab && tab.ip && tab.device.includes('iPad'));
  assert.ok(list.some((d) => d.me));
  assert.equal((await req(`/api/devices/${tab.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await req('/api/stats', { headers: { cookie: oc }, auth: false })).status, 401, 'appareil déconnecté');
  assert.equal((await req('/api/stats')).status, 200, 'cet appareil reste connecté');
});

test('clés d\'accès : droits respectés, gestion impossible avec une clé, révocation', async () => {
  const c = await req('/api/keys', { method: 'POST', body: { name: 'Raccourci', scope: 'clip', days: 30 } });
  assert.equal(c.status, 200, c.text);
  const k = c.json.secret;
  assert.match(k, /^pk_/);
  const withKey = (p, o = {}) => req(p, { ...o, auth: false, headers: { authorization: `Bearer ${k}`, ...(o.headers || {}) } });
  assert.equal((await withKey('/api/clips', { method: 'POST', body: { text: 'depuis un script' } })).status, 200);
  assert.ok((await withKey('/api/clips')).json.clips.some((x) => x.text === 'depuis un script'));
  assert.equal((await withKey('/api/list')).status, 403, 'presse-papiers seulement');
  assert.equal((await withKey('/api/keys')).status, 403, 'jamais de gestion avec une clé');
  assert.equal((await req('/api/stats', { auth: false, headers: { authorization: 'Bearer pk_faux12345_xxxxxxxxxxxxxxxxxxxxxxxx' } })).status, 401);
  const full = (await req('/api/keys', { method: 'POST', body: { name: 'Sauvegarde', scope: 'read' } })).json;
  assert.equal((await req('/api/list', { auth: false, headers: { 'x-api-key': full.secret } })).status, 200);
  assert.equal((await req('/api/mkdir', { method: 'POST', body: { path: 'x' }, auth: false, headers: { 'x-api-key': full.secret } })).status, 403);
  assert.equal((await req(`/api/keys/${c.json.key.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await withKey('/api/clips')).status, 401, 'clé révoquée');
  await req(`/api/keys/${full.key.id}`, { method: 'DELETE' });
});

test('presse-papiers : suivi des copies et profils de variables d\'une note', async () => {
  const r = await req('/api/clips', { method: 'POST', body: { text: 'show vlan brief' } });
  await req(`/api/clips/${r.json.clip.id}/copied`, { method: 'POST', body: {}, headers: { 'x-user': 'PC bureau' } });
  const cp = await req(`/api/clips/${r.json.clip.id}/copied`, { method: 'POST', body: {}, headers: { 'x-user': 'PC bureau' } });
  assert.equal(cp.json.copies.length, 1, 'un appareil compté une fois');
  await req(`/api/clips/${r.json.clip.id}`, { method: 'DELETE' });
  const n = (await req('/api/notes', { method: 'POST', body: { title: 'Procédure', text: 'vlan {{vlan_id}}' } })).json;
  const up = await req(`/${n.note.code}`, { method: 'PUT', auth: false, headers: { 'x-note-key': n.key }, body: { profiles: { Production: { vlan_id: '30', 'mauvais nom': 'x' }, Labo: { vlan_id: '99' } } } });
  assert.deepEqual(up.json.note.profiles, { Production: { vlan_id: '30' }, Labo: { vlan_id: '99' } });
  await req(`/${n.note.code}`, { method: 'DELETE', auth: false, headers: { 'x-note-key': n.key } });
});

test('clés d\'accès : la révocation coupe le flux temps réel ouvert avec la clé', async () => {
  const c = (await req('/api/keys', { method: 'POST', body: { name: 'Flux', scope: 'full' } })).json;
  const r = await fetch(`${base}/api/events`, { headers: { authorization: `Bearer ${c.secret}` } });
  assert.equal(r.status, 200);
  const reader = r.body.getReader();
  await reader.read();
  await req(`/api/keys/${c.key.id}`, { method: 'DELETE' });
  let done = false;
  for (let i = 0; i < 20 && !done; i++) done = (await reader.read()).done;
  assert.ok(done, 'le flux doit être fermé');
});

test('anti-énumération : trop de codes inexistants → blocage temporaire', async () => {
  let last = 0;
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  for (let i = 0; i < 25; i++) last = (await req(`/ZZ${A[i % A.length]}${(i % 8) + 2}`, { auth: false })).status;
  assert.equal(last, 429);
});

test('presse-papiers : destinataire, secret protégé par mot de passe, expiration', async () => {
  const pour = await req('/api/clips', { method: 'POST', body: { text: 'pour le téléphone', to: 'Téléphone' } });
  assert.equal(pour.json.clip.to, 'Téléphone');
  const s = await req('/api/clips', { method: 'POST', body: { text: 'Wi-Fi : secret123', secret: true, ttlMin: 2, password: 'labo' } });
  assert.equal(s.status, 200);
  assert.equal(s.json.clip.text, '', 'le texte protégé ne doit pas être renvoyé');
  assert.equal(s.json.clip.locked, true);
  assert.ok(s.json.clip.until > Date.now() + 60e3 && s.json.clip.until <= Date.now() + 121e3);
  const id = s.json.clip.id;
  assert.equal((await req(`/api/clips/${id}/reveal`, { method: 'POST', body: { password: 'faux' } })).status, 403);
  const ok = await req(`/api/clips/${id}/reveal`, { method: 'POST', body: { password: 'labo' } });
  assert.equal(ok.json.text, 'Wi-Fi : secret123');
  const libre = await req('/api/clips', { method: 'POST', body: { text: 'secret sans mot de passe', secret: true } });
  assert.equal(libre.json.clip.text, 'secret sans mot de passe');
  assert.equal(libre.json.clip.secret, true);
  for (const c of [pour, s, libre]) await req(`/api/clips/${c.json.clip.id}`, { method: 'DELETE' });
});

test('étiquettes : enregistrement, suivi au renommage, suppression avec le fichier', async () => {
  await upload('etiq.txt', Buffer.from('x'));
  const set = await req('/api/tags', { method: 'PUT', body: { key: 'f:etiq.txt', tags: ['Réseau', 'Réseau', ' NetBox '] } });
  assert.deepEqual(set.json.tags, ['Réseau', 'NetBox']);
  assert.equal((await req('/api/tags', { method: 'PUT', body: { key: 'f:../x', tags: ['a'] } })).status, 400);
  await req('/api/rename', { method: 'POST', body: { from: 'etiq.txt', to: 'etiq2.txt' } });
  let all = (await req('/api/tags')).json.tags;
  assert.deepEqual(all['f:etiq2.txt'], ['Réseau', 'NetBox']);
  assert.equal(all['f:etiq.txt'], undefined);
  await req('/api/delete', { method: 'POST', body: { paths: ['etiq2.txt'] } });
  all = (await req('/api/tags')).json.tags;
  assert.equal(all['f:etiq2.txt'], undefined);
});

test('stockage : liste des plus gros fichiers et répartition', async () => {
  await upload('gros.mp4', Buffer.alloc(300000, 1));
  const r = await req('/api/storage');
  assert.equal(r.status, 200);
  assert.ok(r.json.top.some((f) => f.path === 'gros.mp4' && f.size === 300000));
  assert.ok(r.json.kinds.video >= 300000);
  assert.ok(!r.json.top.some((f) => f.path.startsWith('.partial')));
});

test('changement du mot de passe : ancien refusé, nouveau accepté, session gardée', async () => {
  assert.equal((await req('/api/password', { method: 'POST', body: { current: 'faux', next: 'nouveau-mdp-123' } })).status, 403);
  assert.equal((await req('/api/password', { method: 'POST', body: { current: PW, next: 'court' } })).status, 400);
  const ok = await req('/api/password', { method: 'POST', body: { current: PW, next: 'nouveau-mdp-123' } });
  assert.equal(ok.status, 200);
  const old = cookie;
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/stats')).status, 200, 'la session courante reste ouverte');
  assert.equal((await req('/api/stats', { headers: { cookie: old }, auth: false })).status, 401, 'les autres sessions sont fermées');
  assert.equal((await req('/login', { method: 'POST', body: { password: PW }, auth: false })).status, 401);
  assert.equal((await req('/login', { method: 'POST', body: { password: 'nouveau-mdp-123' }, auth: false })).status, 200);
});

test('presse-papiers : un texte adressé n\'est montré qu\'au destinataire et ne passe pas dans l\'activité', async () => {
  const r = await req('/api/clips', { method: 'POST', body: { text: 'jeton-pour-bob', to: 'Bob' }, headers: { 'x-user': 'Alice' } });
  const id = r.json.clip.id;
  assert.equal((await req(`/api/clips/${id}/reveal`, { method: 'POST', body: {}, headers: { 'x-user': 'Eve' } })).status, 404);
  assert.equal((await req(`/api/clips/${id}/reveal`, { method: 'POST', body: {}, headers: { 'x-user': 'Bob' } })).json.text, 'jeton-pour-bob');
  const act = await req('/api/activity');
  if (act.status === 200) assert.ok(!JSON.stringify(act.json).includes('jeton-pour-bob'));
  await req(`/api/clips/${id}`, { method: 'DELETE' });
});
