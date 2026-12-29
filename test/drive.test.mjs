// Google Drive : connexion par code d'appareil et envoi par morceaux, contre un faux Google local
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';

const ROOT = path.resolve(import.meta.dirname, '..');
const PW = 'mot-de-passe-test';
let dir; let child; let base; let cookie = ''; let google;
const fake = { approved: false, folders: [], uploads: {}, files: [], polls: 0, aboutOff: false, slow: 0, killed: 0 };
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`;
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const body = (r) => new Promise((res) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => res(Buffer.concat(c))); });

async function req(p, { method = 'GET', json } = {}) {
  const h = { cookie };
  if (json !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(base + p, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  const txt = await r.text();
  let j = null;
  try { j = JSON.parse(txt); } catch { /* pas du JSON */ }
  return { status: r.status, json: j, text: txt };
}
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('délai dépassé'); await new Promise((r) => setTimeout(r, 150)); } };

before(async () => {
  // faux Google : OAuth (code d'appareil, jetons) et API Drive (dossiers, envoi par reprise)
  google = http.createServer(async (rq, rs) => {
    const u = new URL(rq.url, 'http://g');
    const b = await body(rq);
    const send = (code, o, headers = {}) => { rs.writeHead(code, { 'content-type': 'application/json', ...headers }); rs.end(JSON.stringify(o)); };
    const form = Object.fromEntries(new URLSearchParams(b.toString()));
    if (u.pathname === '/device/code' && form.client_id?.startsWith('999')) return send(401, { error: 'invalid_client', error_description: "Only clients of type 'TVs and Limited Input devices' can use the OAuth 2.0 flow" });
    if (u.pathname === '/token' && form.grant_type === 'authorization_code') return form.code === 'bon-code' && form.redirect_uri?.endsWith('/api/drive/callback') ? send(200, { access_token: 'acc-3', refresh_token: 'ref-web', expires_in: 3600, id_token: idToken('autre@example.com') }) : send(400, { error: 'invalid_grant' });
    if (u.pathname === '/device/code') return send(200, { device_code: 'dev-1', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', interval: 1, expires_in: 60 });
    if (u.pathname === '/token' && form.grant_type?.endsWith('device_code')) { fake.polls++; return fake.approved ? send(200, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3600 }) : send(428, { error: 'authorization_pending' }); }
    if (u.pathname === '/token' && form.grant_type === 'refresh_token') return send(200, { access_token: 'acc-2', expires_in: 3600 });
    if (u.pathname === '/revoke') return send(200, {});
    if (rq.headers.authorization?.startsWith('Bearer acc-') !== true) return send(401, { error: { message: 'jeton' } });
    if (u.pathname === '/drive/v3/about' && fake.aboutOff) return send(403, { error: { code: 403, message: 'Google Drive API has not been used in project 123456 before or it is disabled.' } });
    if (u.pathname === '/drive/v3/about') return send(200, { user: { emailAddress: 'eleve@example.com', displayName: 'Élève' }, storageQuota: { limit: '16106127360', usage: '1000', usageInDrive: '500' } });
    if (u.pathname === '/drive/v3/files' && rq.method === 'POST') { const m = JSON.parse(b); fake.folders.push(m); return send(200, { id: `dossier-${fake.folders.length}` }); }
    if (u.pathname === '/upload/drive/v3/files' && rq.method === 'POST') {
      const m = JSON.parse(b);
      const id = `up-${Object.keys(fake.uploads).length + 1}`;
      fake.uploads[id] = { meta: m, size: Number(rq.headers['x-upload-content-length']), got: 0 };
      return send(200, {}, { location: `http://127.0.0.1:${google.address().port}/session/${id}` });
    }
    if (u.pathname.startsWith('/session/') && rq.method === 'DELETE') { fake.killed++; rs.writeHead(499); return rs.end(); }
    if (u.pathname.startsWith('/session/') && rq.method === 'PUT' && fake.slow) await new Promise((r) => setTimeout(r, fake.slow));
    if (u.pathname.startsWith('/session/') && rq.method === 'PUT') {
      const up = fake.uploads[u.pathname.split('/').pop()];
      up.got += b.length;
      if (up.got < up.size) { rs.writeHead(308, { range: `bytes=0-${up.got - 1}` }); return rs.end(); }
      fake.files.push({ name: up.meta.name, parents: up.meta.parents, size: up.got });
      return send(200, { id: 'fichier' });
    }
    send(404, { error: { message: 'inconnu' } });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => google.once('listening', r));
  const g = `http://127.0.0.1:${google.address().port}`;

  dir = mkdtempSync(path.join(tmpdir(), 'partage-drive-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, PORT: String(port), HOST: '127.0.0.1', HTTPS: 'off', TAILSCALE_FUNNEL: 'off', PUBLIC_URL: '',
    SHARE_DIR: path.join(dir, 'storage'), DATA_DIR: path.join(dir, 'data'), AUTH_FILE: path.join(dir, 'auth.json'),
    CERT_DIR: path.join(dir, 'certs'), PARTAGE_CONFIG: path.join(dir, 'aucun.env'), GOOGLE_OAUTH_BASE: g, DRIVE_API_BASE: g,
  };
  mkdirSync(path.join(dir, 'storage', 'TP réseau'), { recursive: true });
  writeFileSync(path.join(dir, 'storage', 'TP réseau', 'vlan.pkt'), Buffer.alloc(40 << 20, 7)); // 40 Mo : trois morceaux
  writeFileSync(path.join(dir, 'storage', 'vide.txt'), '');
  execFileSync(process.execPath, [path.join(ROOT, 'server.js'), '--set-password', PW], { env });
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('le serveur ne démarre pas')), 15000);
    child.stdout.on('data', (d) => { if (String(d).includes('Partage prêt')) { clearTimeout(t); res(); } });
    child.on('exit', (c) => rej(new Error(`serveur arrêté (code ${c})`)));
  });
  const r = await fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(async () => {
  if (child && child.exitCode === null) { const e = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await e; }
  google?.close();
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('Drive : identifiants vérifiés et jamais renvoyés au navigateur', async () => {
  assert.equal((await req('/api/drive')).json.configured, false);
  assert.equal((await req('/api/drive/config', { method: 'PUT', json: { clientId: 'pas-un-id', clientSecret: 'secret-de-test' } })).status, 400);
  const ok = await req('/api/drive/config', { method: 'PUT', json: { clientId: '123456789012-abcdefghij0123456789klmnopqrstuv.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret_de_test' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.configured, true);
  assert.ok(!ok.text.includes('GOCSPX'), 'le secret ne sort jamais du serveur');
  await until(() => existsSync(path.join(dir, 'data', 'drive.json')));
  const st = statSync(path.join(dir, 'data', 'drive.json'));
  if (process.platform !== 'win32') assert.equal(st.mode & 0o077, 0, 'drive.json lisible par le seul propriétaire'); // pas de droits Unix sous Windows
});

test('Drive : connexion par code, puis envoi d\'un dossier par morceaux', async () => {
  const c = await req('/api/drive/connect', { method: 'POST', json: {} });
  assert.equal(c.json.pending.userCode, 'ABCD-EFGH');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await req('/api/drive')).json.connected, false, 'en attente de l\'accord');
  fake.approved = true;
  const s = await until(async () => { const d = (await req('/api/drive')).json; return d.connected && d; });
  assert.equal(s.email, 'eleve@example.com');
  assert.equal(s.quota.limit, 16106127360);
  assert.equal((await req('/api/drive/send', { method: 'POST', json: { paths: ['TP réseau', 'vide.txt'] } })).json.count, 2);
  const jobs = await until(async () => { const j = (await req('/api/drive')).json.jobs; return j.every((x) => x.state === 'done' || x.state === 'error') && j; }, 20000);
  assert.deepEqual(jobs.map((j) => [j.name, j.state, j.error]), [['vlan.pkt', 'done', ''], ['vide.txt', 'done', '']]);
  const big = fake.files.find((f) => f.name === 'vlan.pkt');
  assert.equal(big.size, 40 << 20);
  assert.deepEqual(fake.folders.map((f) => f.name), ['Partage', 'TP réseau'], 'mêmes dossiers que sur le serveur');
  assert.deepEqual(big.parents, ['dossier-2']);
  assert.ok(fake.files.some((f) => f.name === 'vide.txt' && f.size === 0));
});

test('Drive : une clé d\'accès ne peut pas y toucher ; déconnexion', async () => {
  const k = (await req('/api/keys', { method: 'POST', json: { name: 'Script', scope: 'full' } })).json.secret;
  // un flux ouvert avec une clé ne reçoit jamais l'état de Drive (ni le code de connexion)
  const es = await fetch(`${base}/api/events`, { headers: { authorization: `Bearer ${k}` } });
  const rd = es.body.getReader();
  await req('/api/drive/connect', { method: 'POST', json: {} });
  let seen = '';
  const t0 = Date.now();
  while (Date.now() - t0 < 1500) {
    const r = await Promise.race([rd.read(), new Promise((res) => setTimeout(() => res({ value: null }), 300))]);
    if (r.value) seen += Buffer.from(r.value).toString();
  }
  rd.cancel();
  assert.ok(!seen.includes('ABCD-EFGH') && !seen.includes('"type":"drive"'), 'le code de connexion ne part pas vers une clé');
  assert.equal((await fetch(`${base}/api/drive`, { headers: { authorization: `Bearer ${k}` } })).status, 403);
  const d = await req('/api/drive', { method: 'DELETE' });
  assert.equal(d.json.connected, false);
  assert.equal(d.json.configured, true, 'les identifiants restent pour se reconnecter');
});

test('Drive : client « Application Web » : redirection vers Google puis retour sur Partage', async () => {
  await req('/api/drive/config', { method: 'PUT', json: { clientId: '999999999999-webclientwebclientwebclient00.apps.googleusercontent.com', clientSecret: 'GOCSPX-web_de_test' } });
  const c = (await req('/api/drive/connect', { method: 'POST', json: {} })).json;
  assert.ok(c.authUrl, 'adresse de la page Google');
  const au = new URL(c.authUrl);
  assert.equal(au.searchParams.get('access_type'), 'offline');
  assert.match(au.searchParams.get('prompt'), /select_account/, 'choix du compte Google à chaque connexion');
  assert.ok(au.searchParams.get('redirect_uri').endsWith('/api/drive/callback'));
  const state = au.searchParams.get('state');
  const bad = await fetch(`${base}/api/drive/callback?state=faux&code=bon-code`, { headers: { cookie }, redirect: 'manual' });
  assert.match(bad.headers.get('location'), /drive=err/);
  const ok = await fetch(`${base}/api/drive/callback?state=${state}&code=bon-code`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/?drive=ok');
  const again = await fetch(`${base}/api/drive/callback?state=${state}&code=bon-code`, { headers: { cookie }, redirect: 'manual' });
  assert.match(again.headers.get('location'), /drive=err/, 'un lien de retour ne sert qu\'une fois');
  const s = (await req('/api/drive')).json;
  assert.equal(s.connected, true);
  assert.equal(s.web, true);
  const anon = await fetch(`${base}/api/drive/callback?state=x&code=y`, { redirect: 'manual' });
  assert.match(anon.headers.get('location'), /^\/login\?next=/, 'sans session : connexion à Partage puis retour');
});

test('Drive : API désactivée dans le projet : l\'erreur et le compte restent visibles', async () => {
  await req('/api/drive', { method: 'DELETE' });
  fake.aboutOff = true;
  const c = (await req('/api/drive/connect', { method: 'POST', json: {} })).json;
  const state = new URL(c.authUrl).searchParams.get('state');
  await fetch(`${base}/api/drive/callback?state=${state}&code=bon-code`, { headers: { cookie }, redirect: 'manual' });
  let s = (await req('/api/drive')).json;
  assert.equal(s.connected, true);
  assert.equal(s.email, 'autre@example.com', 'adresse lue dans le jeton d\'identité');
  assert.equal(s.quota, null);
  assert.equal(s.problem?.code, 'api-disabled');
  assert.match(s.problem.url, /drive\.googleapis\.com\?project=123456$/);
  fake.aboutOff = false;
  s = (await req('/api/drive?refresh=1')).json;
  assert.equal(s.problem, null);
  assert.ok(s.quota?.limit > 0, 'espace du Drive lu une fois l\'API activée');
});

test('Drive : un fichier supprimé pendant son envoi n\'est pas gardé à moitié, et rien n\'est supprimé sur le Drive', async () => {
  mkdirSync(path.join(dir, 'storage', 'a-supprimer'), { recursive: true });
  writeFileSync(path.join(dir, 'storage', 'a-supprimer', 'gros.bin'), Buffer.alloc(40 << 20, 1));
  writeFileSync(path.join(dir, 'storage', 'a-supprimer', 'petit.txt'), 'x');
  await req('/api/drive/jobs', { method: 'DELETE' });
  const before = fake.files.length;
  fake.slow = 700;
  await req('/api/drive/send', { method: 'POST', json: { paths: ['a-supprimer'] } });
  await until(async () => (await req('/api/drive')).json.jobs.some((j) => j.state === 'sending' && j.sent > 0), 15000); // premier morceau parti
  assert.equal((await req('/api/delete', { method: 'POST', json: { paths: ['a-supprimer'] } })).status, 200);
  const jobs = await until(async () => { const j = (await req('/api/drive')).json.jobs; return j.every((x) => x.state !== 'queued' && x.state !== 'sending') && j; }, 20000);
  fake.slow = 0;
  assert.deepEqual(jobs.map((j) => j.state), ['cancelled', 'cancelled']);
  assert.equal(fake.files.length, before, 'aucun fichier créé sur le Drive');
  assert.equal(fake.killed, 1, 'la session d\'envoi est abandonnée chez Google');
});
