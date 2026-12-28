'use strict';
/* Partage — pages publiques : déverrouillage par mot de passe et notes partagées.
   La clé d'édition d'une note ne transite que dans le fragment d'URL (#k=…, jamais envoyé au serveur
   dans l'adresse) puis dans l'en-tête x-note-key ; elle est gardée dans ce navigateur. */

const $id = (x) => document.getElementById(x);
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEYS = 'partage.notes';
const keyStore = {
  all() { try { return JSON.parse(localStorage.getItem(KEYS) || '{}'); } catch { return {}; } },
  get(code) { return this.all()[code] || null; },
  set(code, key) { try { const a = this.all(); a[code] = key; localStorage.setItem(KEYS, JSON.stringify(a)); } catch { /* stockage indisponible */ } },
  del(code) { try { const a = this.all(); delete a[code]; localStorage.setItem(KEYS, JSON.stringify(a)); } catch { /* idem */ } },
};

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* contexte non sécurisé */ }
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
function flash(btn, txt) {
  const old = btn.textContent;
  btn.textContent = txt;
  setTimeout(() => { btn.textContent = old; }, 1500);
}
function ago(t) {
  const d = (Date.now() - t) / 1000;
  if (d < 45) return "à l'instant";
  if (d < 3600) return `il y a ${Math.round(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.round(d / 3600)} h`;
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(t);
}
const IMG_TOKEN = /!\[([^\]\n]{0,120})\]\(img:([A-Za-z0-9_-]{8,40}\.(?:png|jpg|gif|webp))\)/g;
const imgRefs = (text) => [...String(text).matchAll(IMG_TOKEN)].map((x) => ({ alt: x[1], file: x[2] }));
const linkify = (h) => h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)"'»]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

// ---------- déverrouillage d'un lien protégé ----------
const uf = $id('unlockForm');
if (uf) {
  uf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = uf.querySelector('button');
    btn.disabled = true;
    $id('unlockErr').textContent = '';
    try {
      const r = await fetch(uf.dataset.unlock, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $id('unlockPw').value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      location.reload();
    } catch (err) {
      $id('unlockErr').textContent = err.message;
      $id('unlockPw').select();
      btn.disabled = false;
    }
  });
}

// ---------- note partagée ----------
const root = $id('note');
if (root) {
  const code = root.dataset.code;
  const base = root.dataset.base;
  const m = /[#&]k=([A-Za-z0-9_-]{20,})/.exec(location.hash);
  if (m) {
    keyStore.set(code, m[1]);
    history.replaceState(null, '', location.pathname); // la clé ne reste pas dans la barre d'adresse
  }
  let key = keyStore.get(code);
  let note = null;
  let canEdit = false;
  let dirty = false;
  let saving = false;
  let saveTimer = 0;
  let conflict = null;
  const readLink = `${root.dataset.public || location.origin}${base}`;
  const hdr = () => (key ? { 'x-note-key': key } : {});

  const safeName = () => (note.title || 'note').replace(/[/\\:*?"<>|]/g, '_').slice(0, 100);
  // texte affiché : liens cliquables, images à leur place
  // ---------- procédures : variables {{nom}}, profils, étapes à cocher, commandes ----------
  const VAR_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*\}\}/g;
  const varsIn = (text) => [...new Set([...String(text).matchAll(VAR_RE)].map((x) => x[1]))];
  const LS = (k) => `partage.${k}.${code}`;
  const loadJson = (k, d) => { try { return JSON.parse(localStorage.getItem(LS(k)) || 'null') ?? d; } catch { return d; } };
  const saveJson = (k, v) => { try { localStorage.setItem(LS(k), JSON.stringify(v)); } catch { /* indisponible */ } };
  let vals = loadJson('vars', {});
  let profile = loadJson('profile', '');
  let checks = loadJson('checks', {});
  let codeTexts = [];
  const fill = (s) => String(s).replace(VAR_RE, (all, k) => (vals[k] ? vals[k] : all));
  const isFence = (l) => /^\s*```/.test(l);
  const isCmd = (l) => /^\s*\$ /.test(l);

  // chaque morceau de texte est échappé séparément : rien de généré ne se retrouve dans un attribut
  function inline(s, withLinks = true) {
    const re = new RegExp(`${IMG_TOKEN.source}|${VAR_RE.source}`, 'g');
    let out = '';
    let last = 0;
    const txt = (x) => (withLinks ? linkify(escH(x)) : escH(x));
    for (const m of s.matchAll(re)) {
      out += txt(s.slice(last, m.index));
      if (m[2]) out += `<img class="n-img" src="${base}/img/${m[2]}" alt="${escH(m[1])}" loading="lazy">`;
      else out += vals[m[3]] ? `<mark class="n-var" title="${escH(m[3])}">${escH(vals[m[3]])}</mark>` : `<mark class="n-var empty" title="Variable à remplir">${escH(m[3])}</mark>`;
      last = m.index + m[0].length;
    }
    return out + txt(s.slice(last));
  }
  function codeBlock(lines) {
    const k = codeTexts.push(fill(lines.join('\n'))) - 1;
    return `<div class="n-code"><pre><code>${lines.map((l) => inline(l, false)).join('\n')}</code></pre><button class="btn outline sm" type="button" data-copy="${k}">Copier</button></div>`;
  }
  function renderBody(text) {
    codeTexts = [];
    const lines = String(text ?? '').split('\n');
    let out = '';
    let code = null;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (isFence(l)) { if (code) { out += codeBlock(code); code = null; } else code = []; continue; }
      if (code) { code.push(l); continue; }
      if (isCmd(l)) { const cmds = []; while (i < lines.length && isCmd(lines[i])) cmds.push(lines[i++].replace(/^\s*\$ /, '')); i--; out += codeBlock(cmds); continue; }
      const cb = /^\s*[-*] \[( |x|X)\] (.*)$/.exec(l);
      if (cb) {
        const on = checks[i] ?? cb[1] !== ' ';
        out += `<label class="n-check${on ? ' done' : ''}"><input type="checkbox" data-line="${i}"${on ? ' checked' : ''}><span>${inline(cb[2])}</span></label>`;
        continue;
      }
      out += inline(l);
      // une ligne qui n'est qu'une image n'ajoute pas de ligne vide en dessous
      if (i < lines.length - 1 && !new RegExp(`^\\s*${IMG_TOKEN.source}\\s*$`).test(l)) out += '\n';
    }
    if (code) out += codeBlock(code);
    return out;
  }
  // clics dans le texte rendu : copier une commande (avec les valeurs), cocher une étape
  function bindBody(el) {
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-copy]');
      if (b) flash(b, (await copyText(codeTexts[Number(b.dataset.copy)])) ? 'Copié ✓' : 'Échec');
    });
    el.addEventListener('change', (e) => {
      const c = e.target.closest('input[data-line]');
      if (!c) return;
      checks[c.dataset.line] = c.checked;
      saveJson('checks', checks);
      c.closest('label').classList.toggle('done', c.checked);
    });
  }

  // panneau des variables : profil (Production, Recette, Labo…) puis une valeur par variable
  function varsPanel(text) {
    const names = varsIn(text);
    if (!names.length) return '';
    const profs = Object.keys(note.profiles || {});
    const changed = profile && note.profiles?.[profile] && names.some((k) => (note.profiles[profile][k] || '') !== (vals[k] || ''));
    return `<section class="n-vars" id="nVars">
      <div class="n-vars-head"><strong>Variables</strong>
        <select class="select" id="nProfile" aria-label="Profil">${profs.length ? '' : '<option value="">Aucun profil</option>'}<option value=""${profile ? '' : ' selected'}>Valeurs personnalisées</option>${profs.map((p) => `<option value="${escH(p)}"${p === profile ? ' selected' : ''}>${escH(p)}</option>`).join('')}</select>
        ${canEdit ? `<button class="btn outline sm" type="button" id="nProfSave">${changed ? `Enregistrer dans « ${escH(profile)} »` : 'Enregistrer comme profil…'}</button>${profile ? '<button class="btn outline sm tint-red" type="button" id="nProfDel">Supprimer le profil</button>' : ''}` : ''}
        <span class="n-vars-sp"></span>
        ${codeLinesOf(text).length ? '<button class="btn primary sm" type="button" id="nSh">Exporter en .sh</button>' : ''}
      </div>
      <div class="n-vars-grid">${names.map((k) => `<label class="field"><span class="label mono">${escH(k)}</span><input class="input" data-var="${escH(k)}" value="${escH(vals[k] || '')}" placeholder="à remplir" autocomplete="off" spellcheck="false"></label>`).join('')}</div>
    </section>`;
  }
  function bindVars(rerender) {
    const box = $id('nVars');
    if (!box) return;
    box.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-var]');
      if (!inp) return;
      vals[inp.dataset.var] = inp.value;
      saveJson('vars', vals);
      rerender(false);
    });
    $id('nProfile').onchange = (e) => {
      profile = e.target.value;
      saveJson('profile', profile);
      if (profile && note.profiles?.[profile]) { vals = { ...vals, ...note.profiles[profile] }; saveJson('vars', vals); }
      rerender(true);
    };
    if ($id('nProfSave')) $id('nProfSave').onclick = async () => {
      let name = profile;
      if (!name) { name = (prompt('Nom du profil (par exemple Production, Recette, Labo) :') || '').trim().slice(0, 40); if (!name) return; }
      const names = varsIn(currentText());
      const prof = {};
      for (const k of names) prof[k] = vals[k] || '';
      await saveProfiles({ ...(note.profiles || {}), [name]: prof }, `profil « ${name} » enregistré ✓`);
      profile = name;
      saveJson('profile', profile);
      rerender(true);
    };
    if ($id('nProfDel')) $id('nProfDel').onclick = async () => {
      if (!confirm(`Supprimer le profil « ${profile} » ?`)) return;
      const p = { ...(note.profiles || {}) };
      delete p[profile];
      await saveProfiles(p, 'profil supprimé ✓');
      profile = '';
      saveJson('profile', profile);
      rerender(true);
    };
    if ($id('nSh')) $id('nSh').onclick = exportSh;
  }
  async function saveProfiles(profiles, msg) {
    try {
      const r = await fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json', ...hdr() }, body: JSON.stringify({ profiles }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      note.profiles = d.note.profiles;
      note.version = d.note.version;
      setStatus(msg, 'ok');
    } catch (err) { setStatus(`profil non enregistré : ${err.message}`, 'bad'); }
  }
  const currentText = () => (canEdit && $id('nText') ? $id('nText').value : note.text);

  // export .sh : les commandes (blocs ``` et lignes « $ ») avec les variables en tête, le reste en commentaires
  function codeLinesOf(text) {
    const out = [];
    let inCode = false;
    for (const l of String(text).split('\n')) {
      if (isFence(l)) { inCode = !inCode; continue; }
      if (inCode) out.push(l);
      else if (isCmd(l)) out.push(l.replace(/^\s*\$ /, ''));
    }
    return out;
  }
  const shQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  function exportSh() {
    const text = currentText();
    const names = varsIn(text);
    const title = (canEdit && $id('nTitle') ? $id('nTitle').value : note.title) || 'Procédure';
    const out = ['#!/usr/bin/env bash', `# ${title.replace(/\n/g, ' ')}`, `# Exporté de Partage le ${new Date().toLocaleString('fr-FR')}${profile ? `, profil « ${profile} »` : ''}`, 'set -euo pipefail', ''];
    if (names.length) {
      out.push('# Variables');
      for (const k of names) out.push(`${k}=${shQuote(vals[k] || '')}${vals[k] ? '' : '  # à remplir'}`);
      out.push('');
    }
    let inCode = false;
    for (const l of text.split('\n')) {
      if (isFence(l)) { inCode = !inCode; continue; }
      const sub = (s) => s.replace(VAR_RE, (_, k) => `\${${k}}`);
      if (inCode) out.push(sub(l));
      else if (isCmd(l)) out.push(sub(l.replace(/^\s*\$ /, '')));
      else if (l.trim() && !new RegExp(`^\\s*${IMG_TOKEN.source}\\s*$`).test(l)) out.push(`# ${fill(l.replace(/^\s*[-*] \[[ xX]\] /, '- ').replace(IMG_TOKEN, '[image]')).trim()}`);
      else if (!l.trim()) out.push('');
    }
    const blob = new Blob([`${out.join('\n').replace(/\n{3,}/g, '\n\n')}\n`], { type: 'text/x-shellscript' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${safeName()}.sh`;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // PDF : mise en page d'impression (titre, texte, images), puis « Enregistrer en PDF » dans la fenêtre du système
  async function printNote() {
    const text = canEdit && $id('nText') ? $id('nText').value : note.text;
    const title = canEdit && $id('nTitle') ? $id('nTitle').value : note.title;
    document.querySelector('.n-print')?.remove();
    const el = document.createElement('article');
    el.className = 'n-print';
    el.innerHTML = `<h1>${escH(title || 'Note sans titre')}</h1>
      <p class="meta">Par ${escH(note.by)}, modifiée le ${new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(note.updatedAt)}</p>
      <div class="body">${renderBody(text) || ''}</div>`;
    for (const img of el.querySelectorAll('img')) img.loading = 'eager';
    document.body.append(el);
    await Promise.all([...el.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))));
    const before = document.title;
    document.title = safeName(); // nom proposé pour le fichier PDF
    window.print();
    setTimeout(() => { document.title = before; el.remove(); }, 1000);
  }

  // images : collage, glisser-déposer ou bouton, insérées à l'endroit du curseur
  async function addImages(files) {
    const imgs = [...files].filter((f) => /^image\/(png|jpe?g|gif|webp)$/.test(f.type));
    if (!imgs.length) { setStatus('format non pris en charge : PNG, JPEG, GIF ou WebP', 'bad'); return; }
    const ta = $id('nText');
    for (const [i, f] of imgs.entries()) {
      setStatus(`envoi de l'image${imgs.length > 1 ? ` ${i + 1} sur ${imgs.length}` : ''}…`);
      try {
        const r = await fetch(`${base}/img`, { method: 'POST', headers: { 'content-type': f.type, ...hdr() }, body: f });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
        const alt = (f.name && !/^image\.\w+$/i.test(f.name) ? f.name.replace(/\.\w+$/, '') : 'Image').replace(/[\]\n]/g, ' ').slice(0, 60);
        const at = ta.selectionStart ?? ta.value.length;
        const before = ta.value.slice(0, at);
        const ins = `${before && !before.endsWith('\n') ? '\n' : ''}![${alt}](${d.ref})\n`;
        ta.setRangeText(ins, at, ta.selectionEnd ?? at, 'end');
        ta.dispatchEvent(new Event('input'));
      } catch (err) { setStatus(`image non ajoutée : ${err.message}`, 'bad'); return; }
    }
  }
  function renderThumbs() {
    const box = $id('nImgs');
    if (!box) return;
    const refs = imgRefs($id('nText').value);
    box.hidden = !refs.length;
    box.innerHTML = refs.length ? `<span class="n-lbl">Images de la note</span><div class="n-thumbs">${refs.map((r) => `<a href="${base}/img/${r.file}" target="_blank" rel="noopener" title="${escH(r.alt)}"><img src="${base}/img/${r.file}" alt="${escH(r.alt)}" loading="lazy"></a>`).join('')}</div>` : '';
  }

  const setStatus = (txt, cls = '') => { const el = $id('nStatus'); if (el) { el.textContent = txt; el.className = `n-status ${cls}`; } };

  function renderView() {
    root.innerHTML = `
      <header class="n-head">
        <h1 class="n-title">${escH(note.title || 'Note sans titre')}</h1>
        <p class="n-meta">Par ${escH(note.by)} · modifiée <span id="nAgo">${ago(note.updatedAt)}</span> · <span class="n-live" id="nLive">en direct</span>${note.locked ? ' · protégée' : ''}</p>
      </header>
      <div class="n-bar">
        <button class="btn primary sm" id="nCopy">Copier le texte</button>
        <button class="btn outline sm" id="nLink">Copier le lien</button>
        <a class="btn outline sm" id="nDl" download="${escH(safeName())}.txt" href="${base}/raw">Télécharger .txt</a>
        <button class="btn outline sm" id="nPdf">Télécharger en PDF</button>
      </div>
      ${varsPanel(note.text)}
      <article class="n-view" id="nView">${renderBody(note.text) || '<span class="muted">Note vide.</span>'}</article>
      <p class="n-foot">Seule la personne qui a créé cette note peut la modifier.</p>`;
    $id('nCopy').onclick = async (e) => flash(e.target, (await copyText(note.text)) ? 'Copié ✓' : 'Échec');
    $id('nLink').onclick = async (e) => flash(e.target, (await copyText(readLink)) ? 'Lien copié ✓' : 'Échec');
    $id('nPdf').onclick = printNote;
    bindBody($id('nView'));
    bindVars((full) => {
      if (full) { renderView(); return; }
      $id('nView').innerHTML = renderBody(note.text);
    });
  }

  function renderEdit() {
    root.innerHTML = `
      <header class="n-head">
        <input class="n-title-in" id="nTitle" maxlength="120" placeholder="Titre de la note" value="${escH(note.title)}" aria-label="Titre">
        <p class="n-meta">Vous êtes le créateur · <span id="nStatus" class="n-status">enregistrée</span> · <span class="n-live" id="nLive">en direct</span></p>
      </header>
      <div class="n-conflict" id="nConflict" hidden>
        <span>Cette note a été modifiée sur un autre appareil.</span>
        <button class="btn outline sm" id="nTheirs">Charger cette version</button>
        <button class="btn primary sm" id="nMine">Garder la mienne</button>
      </div>
      <div class="n-tools">
        <button class="btn outline sm" id="nAddImg" type="button">Ajouter une image</button>
        <button class="btn outline sm" id="nPrev" type="button" aria-pressed="false">Aperçu</button>
        <span class="n-hint-inline">ou collez une capture (Ctrl+V) ou glissez une image dans le texte</span>
        <input type="file" id="nImgIn" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
      </div>
      <textarea class="n-edit" id="nText" placeholder="Écrivez ici… Tout est enregistré automatiquement et visible en direct par les personnes qui ont le lien." aria-label="Texte de la note">${escH(note.text)}</textarea>
      <div class="n-preview" id="nPreview" hidden></div>
      <div class="n-imgs" id="nImgs" hidden></div>
      <p class="n-help">Procédure : écrivez <code>{{nom}}</code> pour une variable, <code>- [ ] étape</code> pour une case à cocher, une ligne <code>$ commande</code> ou un bloc entre <code>\`\`\`</code> pour des commandes à copier.</p>
      <section class="n-share">
        <div class="n-share-main">
          <div class="n-row"><span class="n-lbl">Lien de lecture</span><code id="nRead">${escH(readLink)}</code><button class="btn primary sm" id="nCopyRead">Copier</button></div>
          <div class="n-row"><span class="n-lbl">Lien d'édition</span><code class="secret">${escH(readLink)}#k=••••••</code><button class="btn outline sm" id="nCopyEdit">Copier</button></div>
          <p class="n-hint">Le lien d'édition permet de modifier la note depuis un autre appareil : ne le donnez à personne.</p>
          <div class="n-row n-pw"><span class="n-lbl">Mot de passe</span>
            <input class="input" type="password" id="nPw" placeholder="${note.locked ? 'Protégée : nouveau mot de passe' : 'Aucun (lecture libre)'}" autocomplete="new-password">
            <button class="btn outline sm" id="nPwSet">${note.locked ? 'Changer' : 'Protéger'}</button>
            ${note.locked ? '<button class="btn outline sm tint-red" id="nPwDel">Retirer</button>' : ''}</div>
        </div>
        <div class="qr n-qr" id="nQr" title="QR code du lien de lecture"></div>
      </section>
      <div class="n-bar end">
        <a class="btn outline sm" href="${base}/raw" download="${escH(safeName())}.txt">Télécharger .txt</a>
        <button class="btn outline sm" id="nPdf">Télécharger en PDF</button>
        <button class="btn outline sm tint-red" id="nDel">Supprimer la note</button>
      </div>`;
    const ta = $id('nText');
    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(320, ta.scrollHeight + 4)}px`; };
    grow();
    ta.addEventListener('input', () => { grow(); touch(); renderThumbs(); });
    ta.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      addImages(files);
    });
    ta.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) { e.preventDefault(); ta.classList.add('drop'); } });
    ta.addEventListener('dragleave', () => ta.classList.remove('drop'));
    ta.addEventListener('drop', (e) => {
      ta.classList.remove('drop');
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      ta.focus();
      addImages(e.dataTransfer.files);
    });
    $id('nAddImg').onclick = () => $id('nImgIn').click();
    $id('nImgIn').onchange = (e) => { if (e.target.files.length) addImages(e.target.files); e.target.value = ''; };
    $id('nPdf').onclick = printNote;
    renderThumbs();
    // aperçu : la note telle que la verront les lecteurs, avec variables et commandes
    const prev = $id('nPreview');
    bindBody(prev);
    const drawPreview = (full) => {
      if (full !== false) {
        prev.innerHTML = `${varsPanel(ta.value)}<article class="n-view" id="nPrevBody"></article>`;
        bindVars(drawPreview);
      }
      $id('nPrevBody').innerHTML = renderBody(ta.value) || '<span class="muted">Note vide.</span>';
    };
    $id('nPrev').onclick = () => {
      const on = prev.hidden;
      prev.hidden = !on;
      ta.hidden = on;
      $id('nPrev').setAttribute('aria-pressed', String(on));
      $id('nPrev').textContent = on ? 'Modifier le texte' : 'Aperçu';
      if (on) drawPreview(true); else grow();
    };
    $id('nTitle').addEventListener('input', touch);
    $id('nCopyRead').onclick = async (e) => flash(e.target, (await copyText(readLink)) ? 'Copié ✓' : 'Échec');
    $id('nCopyEdit').onclick = async (e) => flash(e.target, (await copyText(`${readLink}#k=${key}`)) ? 'Copié ✓' : 'Échec');
    $id('nPwSet').onclick = () => setPassword($id('nPw').value);
    if ($id('nPwDel')) $id('nPwDel').onclick = () => setPassword(null);
    $id('nDel').onclick = removeNote;
    $id('nTheirs').onclick = () => { note = conflict; conflict = null; dirty = false; renderEdit(); };
    $id('nMine').onclick = () => { conflict = null; $id('nConflict').hidden = true; save(true); };
    if (window.qrcode) {
      const q = qrcode(0, 'M');
      q.addData(readLink);
      q.make();
      const n = q.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      $id('nQr').innerHTML = `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" shape-rendering="crispEdges"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    }
  }

  function touch() {
    dirty = true;
    setStatus('modifications…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(false), 700);
  }

  async function save(force) {
    if (saving) { clearTimeout(saveTimer); saveTimer = setTimeout(() => save(force), 300); return; }
    if (conflict && !force) return;
    saving = true;
    setStatus('enregistrement…');
    const body = { title: $id('nTitle').value, text: $id('nText').value };
    if (!force) body.baseVersion = note.version;
    try {
      const r = await fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json', ...hdr() }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409) {
        conflict = d.note;
        $id('nConflict').hidden = false;
        setStatus('conflit', 'warn');
        return;
      }
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      // si l'utilisateur a retapé pendant l'enregistrement, on garde son texte
      const stillSame = $id('nText').value === body.text && $id('nTitle').value === body.title;
      note = { ...d.note, text: $id('nText').value, title: $id('nTitle').value };
      note.version = d.note.version;
      if (stillSame) { dirty = false; setStatus('enregistrée ✓', 'ok'); } else touch();
    } catch (err) {
      setStatus(`non enregistrée : ${err.message}`, 'bad');
      saveTimer = setTimeout(() => save(force), 3000);
    } finally { saving = false; }
  }

  async function setPassword(pw) {
    if (pw !== null && !pw) { $id('nPw').focus(); return; }
    try {
      const r = await fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json', ...hdr() }, body: JSON.stringify({ password: pw }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      note = d.note;
      dirty = false;
      renderEdit();
      setStatus(pw ? 'protégée par mot de passe ✓' : 'mot de passe retiré ✓', 'ok');
    } catch (err) { setStatus(err.message, 'bad'); }
  }

  async function removeNote() {
    if (!confirm('Supprimer définitivement cette note ? Le lien ne fonctionnera plus.')) return;
    const r = await fetch(base, { method: 'DELETE', headers: hdr() });
    if (r.ok) {
      keyStore.del(code);
      root.innerHTML = '<h1>Note supprimée</h1><p class="lead">Le lien ne fonctionne plus.</p>';
    } else setStatus('suppression impossible', 'bad');
  }

  let retryN = 0;
  function listen() {
    const es = new EventSource(`${base}/events`);
    es.onopen = () => { retryN = 0; const l = $id('nLive'); if (l) { l.textContent = 'en direct'; l.className = 'n-live'; } };
    es.onerror = () => {
      const l = $id('nLive'); if (l) { l.textContent = 'reconnexion…'; l.className = 'n-live off'; }
      // réponse d'erreur pendant un redémarrage : le navigateur abandonne, on relance nous-mêmes
      if (es.readyState === EventSource.CLOSED) setTimeout(listen, Math.min(30000, 1000 * 2 ** retryN++));
    };
    es.onmessage = (ev) => {
      const d = JSON.parse(ev.data);
      if (d.type === 'deleted') { es.close(); root.innerHTML = '<h1>Note supprimée</h1><p class="lead">Son créateur l\'a supprimée.</p>'; return; }
      if (d.type !== 'update' || d.note.version <= note.version) return;
      if (canEdit) {
        // pendant un enregistrement, le serveur tranche (409 si quelqu'un d'autre a modifié)
        if (saving) return;
        // écho de notre propre enregistrement : rien à faire
        if (d.note.text === $id('nText').value && d.note.title === $id('nTitle').value) { note.version = d.note.version; return; }
        if (dirty || saving) { conflict = d.note; const c = $id('nConflict'); if (c) c.hidden = false; return; }
        note = d.note;
        renderEdit();
        setStatus('mise à jour depuis un autre appareil', 'ok');
      } else {
        note = d.note;
        renderView();
        $id('nView').classList.add('flash');
      }
    };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && es.readyState === 2) listen(); }, { once: true });
  }

  (async () => {
    try {
      const r = await fetch(`${base}/data`, { headers: hdr() });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { location.reload(); return; }
      if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
      note = d.note;
      canEdit = d.canEdit;
      if (key && !canEdit) { keyStore.del(code); key = null; }
      // le créateur d'une note protégée reçoit aussi le cookie de lecture (pour le direct)
      if (canEdit && note.locked) await fetch(`${base}/unlock`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr() }, body: '{}' }).catch(() => {});
      document.title = `${note.title || 'Note'} · Partage`;
      if (canEdit) renderEdit(); else renderView();
      listen();
      if (/(^#|&)pdf\b/.test(location.hash)) { history.replaceState(null, '', location.pathname); setTimeout(printNote, 300); }
      setInterval(() => { const a = $id('nAgo'); if (a && note) a.textContent = ago(note.updatedAt); }, 30000);
    } catch (err) {
      root.innerHTML = `<h1>Note indisponible</h1><p class="lead">${escH(err.message)}</p>`;
    }
  })();
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
}

// ---------- lien public : « Enregistrer dans Photos » (feuille de partage du téléphone) ----------
{
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm' };
  let ok = false;
  try { ok = !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'p.jpg', { type: 'image/jpeg' })] }); } catch { /* non pris en charge */ }
  if (ok) {
    for (const b of document.querySelectorAll('[data-gallery]')) {
      b.hidden = false;
      let file = null; // gardé : si le téléphone exige un nouveau toucher, le second est immédiat
      const label = b.innerHTML;
      b.addEventListener('click', async () => {
        try {
          if (!file) {
            b.disabled = true;
            if (b.classList.contains('sp-btn')) b.textContent = 'Préparation…';
            const r = await fetch(b.dataset.gallery);
            if (!r.ok) throw new Error('fichier introuvable');
            const name = b.dataset.name;
            file = new File([await r.blob()], name, { type: MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
            b.disabled = false;
            b.innerHTML = label;
          }
          await navigator.share({ files: [file] });
        } catch (e) {
          b.disabled = false;
          if (e.name === 'NotAllowedError' && file) { b.innerHTML = label; if (b.classList.contains('sp-btn')) b.textContent = 'Prêt : touchez encore pour enregistrer'; } else if (e.name !== 'AbortError') { b.innerHTML = label; b.title = `Enregistrement impossible : ${e.message}`; if (b.classList.contains('sp-btn')) b.textContent = 'Enregistrement impossible : utilisez « Télécharger »'; }
        }
      });
    }
  }
}
