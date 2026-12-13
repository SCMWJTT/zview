// Zview interface: collections, thumbnail grid, and the mouse-driven viewer.
'use strict';

const $ = (id) => document.getElementById(id);
const fileUrl = (p) => 'zv://f/' + encodeURIComponent(p);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const S = {
  info: null,
  col: null,            // open collection
  paths: new Map(),     // key -> { thumb, preview, ready }
  sel: new Set(),       // selected indices in grid
  anchor: null,
  lastViewed: null,
  folder: null,
  scanned: null,
  busy: false,
  cancel: false
};

function status(t) { $('status').textContent = t || ''; }
function show(screen) {
  $('home').classList.toggle('hidden', screen !== 'home');
  $('grid').classList.toggle('hidden', screen !== 'grid');
  $('editor').classList.toggle('hidden', screen !== 'editor');
  renderCrumb(screen);
}

// ---------------- small text dialog ----------------
function askText(title, value) {
  return new Promise((resolve) => {
    $('modalTitle').textContent = title;
    const inp = $('modalInput');
    inp.value = value || '';
    $('modal').classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
    const done = (v) => {
      $('modal').classList.add('hidden');
      $('modalOk').onclick = $('modalCancel').onclick = inp.onkeydown = null;
      resolve(v);
    };
    $('modalOk').onclick = () => done(inp.value.trim() || null);
    $('modalCancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim() || null); if (e.key === 'Escape') done(null); };
  });
}

// ---------------- title bar ----------------
function renderCrumb(screen) {
  const c = $('crumb');
  c.innerHTML = '';
  if ((screen === 'grid' || screen === 'editor') && S.col) {
    const back = document.createElement('button');
    back.textContent = '‹ Collections';
    back.onclick = async () => { if (Editor.isOpen()) await Editor.close(true); goHome(); };
    const name = document.createElement('button');
    name.className = 'current';
    name.textContent = S.col.name;
    name.title = 'Rename';
    name.onclick = async () => {
      const v = await askText('Rename collection', S.col.name);
      if (v) { S.col.name = v; await zv.saveCollection(S.col); renderCrumb(screen); }
    };
    c.append(back, name);
    if (screen === 'editor') {
      name.title = 'Back to the images';
      name.onclick = () => Editor.close();
    }
  }
}

// ---------------- home ----------------
async function goHome() {
  S.col = null;
  show('home');
  await renderCollections();
}

async function renderCollections() {
  const list = await zv.listCollections();
  const box = $('collections');
  box.innerHTML = '';
  $('colCount').textContent = list.length ? list.length + (list.length === 1 ? ' collection' : ' collections') : '';
  if (!list.length) { box.innerHTML = '<div class="empty">No collections yet. Build one from a folder above.</div>'; return; }
  for (const c of list) {
    const el = document.createElement('div');
    el.className = 'col';
    const when = new Date(c.updated || c.created).toLocaleDateString();
    el.innerHTML = `<div class="cover"></div><div class="meta"><div class="name"></div><div class="muted small">${c.count} images · ${when}</div></div><button class="del" title="Delete collection">Delete</button>`;
    if (c.cover) el.querySelector('.cover').style.backgroundImage = `url("${fileUrl(c.cover)}")`;
    el.querySelector('.name').textContent = c.name;
    el.onclick = () => openCollection(c.id);
    el.querySelector('.del').onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete the collection "${c.name}"?\n\nYour original images are not touched.`)) return;
      await zv.deleteCollection(c.id);
      status(`Deleted collection "${c.name}".`);
      renderCollections();
    };
    box.appendChild(el);
  }
}

$('pickFolder').onclick = async () => {
  const f = await zv.pickFolder();
  if (!f) return;
  S.folder = f;
  $('folderPath').textContent = f;
  if (!$('newName').value.trim()) $('newName').value = f.split(/[\\/]/).filter(Boolean).pop() || 'Collection';
  await rescanPreview();
};
$('recursive').onchange = () => { if (S.folder) rescanPreview(); };

async function rescanPreview() {
  $('scanInfo').textContent = 'Looking for images…';
  $('buildBtn').disabled = true;
  const r = await zv.scan(S.folder, $('recursive').checked);
  S.scanned = r.files;
  $('scanInfo').textContent = scanReport(r);
  $('buildBtn').disabled = !S.scanned.length;
}

function scanReport(r) {
  const mb = r.files.reduce((a, b) => a + b.size, 0) / 1048576;
  let t = `Found ${r.files.length} images (${mb.toFixed(0)} MB).`;
  const sk = Object.entries(r.skipped);
  if (sk.length) t += ` Skipped ${sk.reduce((a, [, n]) => a + n, 0)} other files: ` + sk.map(([e, n]) => `${n} ${e}`).join(', ') + '.';
  if (r.folders && !$('recursive').checked) t += ` ${r.folders} subfolder(s) not included.`;
  if (r.errors.length) t += ` Could not read ${r.errors.length}: ` + r.errors.slice(0, 3).join(', ') + (r.errors.length > 3 ? '…' : '');
  return t;
}

$('buildBtn').onclick = async () => {
  if (!S.scanned || !S.scanned.length || S.busy) return;
  const col = {
    id: newId(),
    name: $('newName').value.trim() || 'Collection',
    source: { folder: S.folder, recursive: $('recursive').checked },
    items: S.scanned.map((f) => ({ path: f.path, name: f.name, key: f.key }))
  };
  await buildCache(col);
  await zv.saveCollection(col);
  S.folder = null; S.scanned = null;
  $('folderPath').textContent = 'No folder chosen';
  $('newName').value = '';
  $('scanInfo').textContent = '';
  $('buildBtn').disabled = true;
  openCollection(col.id);
};

// ---------------- cache building ----------------
async function buildCache(col) {
  S.busy = true; S.cancel = false;
  const paths = await zv.cachePaths(col.items.map((i) => i.key));
  const ready = new Map(paths.map((p) => [p.key, p.ready]));
  const todo = col.items.filter((i) => !ready.get(i.key));
  const dpr = window.devicePixelRatio || 1;
  const previewMax = Math.max(1600, Math.min(3840, Math.round(Math.max(screen.width, screen.height) * dpr)));
  const thumbMax = 480;
  let done = 0, failed = 0, firstError = '';
  const total = todo.length;
  const t0 = performance.now();

  if (total) {
    $('task').classList.remove('hidden');
    const update = () => {
      $('taskText').textContent = `Building previews ${done} of ${total}`;
      $('taskBar').style.width = (100 * done / total) + '%';
    };
    update();
    const workers = Math.max(2, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    let next = 0;
    await Promise.all(Array.from({ length: workers }, async () => {
      const w = new Worker('worker.js');
      while (next < todo.length && !S.cancel) {
        const item = todo[next++];
        const r = await new Promise((res) => {
          w.onmessage = (e) => res(e.data);
          w.postMessage({ id: item.key, url: fileUrl(item.path), previewMax, thumbMax });
        });
        if (r.ok) {
          await zv.cacheWrite(item.key, r.thumb, r.preview);
          item.w = r.w; item.h = r.h;
        } else {
          failed++;
          if (!firstError) firstError = `${item.name}: ${r.error}`;
        }
        done++;
        update();
      }
      w.terminate();
    }));
    $('task').classList.add('hidden');
  }
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const made = done - failed;
  status(S.cancel
    ? `Stopped: ${made} previews made, ${total - done} not built yet (use Update to finish).`
    : `${col.items.length} images in collection: ${made} previews made, ${col.items.length - total} already cached, ${failed} failed (${secs}s).`
      + (firstError ? ` First failure: ${firstError}` : ''));
  S.busy = false;
}
$('taskCancel').onclick = () => { S.cancel = true; };

// ---------------- timing, narration and the play clock ----------------
// A show keeps its image order in sh.items, each image's length in seconds in sh.dur (by image key),
// and the narration sound file's path in sh.narration.
const DEFAULT_LEN = 5, MIN_LEN = 0.5;
function lenOf(sh, k) { const d = sh.dur && sh.dur[k]; return d > 0 ? d : DEFAULT_LEN; }
function fmtTime(t, tenths = true) {
  const d = Math.round(Math.max(0, t) * 10);
  const m = Math.floor(d / 600), s = (d - m * 600) / 10;
  return m + ':' + (tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0'));
}

// Reads a narration file once: a playable copy in memory plus a small outline of its loudness for drawing.
const Narr = new Map();
function loadNarration(p) {
  if (!Narr.has(p)) {
    Narr.set(p, (async () => {
      const res = await fetch(fileUrl(p));
      if (!res.ok) throw new Error('the file could not be opened (' + res.status + ')');
      const blob = await res.blob();
      const ac = new AudioContext();
      let ab;
      try { ab = await ac.decodeAudioData(await blob.arrayBuffer()); }
      catch { throw new Error('it is not a sound file Zview can play'); }
      finally { ac.close(); }
      const rate = 100, n = Math.ceil(ab.duration * rate), per = ab.sampleRate / rate;
      const chans = [];
      for (let c = 0; c < ab.numberOfChannels; c++) chans.push(ab.getChannelData(c));
      const peaks = new Float32Array(n);
      let top = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * per), b = Math.min(ab.length, Math.floor((i + 1) * per));
        let m = 0;
        for (const d of chans) for (let j = a; j < b; j++) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
        peaks[i] = m;
        if (m > top) top = m;
      }
      if (top > 0) for (let i = 0; i < n; i++) peaks[i] /= top;
      return { url: URL.createObjectURL(blob), duration: ab.duration, peaks, rate };
    })().catch((e) => { Narr.delete(p); throw e; }));
  }
  return Narr.get(p);
}

// Reads a video clip once: a playable copy in memory, its length, and a small picture from it.
const Clips = new Map();
function loadClip(p) {
  if (!Clips.has(p)) {
    Clips.set(p, (async () => {
      const res = await fetch(fileUrl(p));
      if (!res.ok) throw new Error('the file could not be opened (' + res.status + ')');
      const url = URL.createObjectURL(await res.blob());
      const v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.src = url;
      await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error('it is not a video Zview can play')); });
      const duration = v.duration;
      if (!(duration > 0) || !isFinite(duration)) throw new Error('its length could not be read');
      await new Promise((ok) => { v.onseeked = ok; v.currentTime = Math.min(0.5, duration / 2); setTimeout(ok, 1500); });
      let thumb = '';
      try {
        const c = document.createElement('canvas');
        c.width = 128; c.height = Math.round(128 * (v.videoHeight / v.videoWidth || 0.5625));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        thumb = c.toDataURL('image/jpeg', 0.8);
      } catch { /* no picture */ }
      v.removeAttribute('src'); v.load();
      return { url, duration, thumb, w: v.videoWidth, h: v.videoHeight };
    })().catch((e) => { Clips.delete(p); throw e; }));
  }
  return Clips.get(p);
}
const baseName = (p) => p.split(/[\\/]/).pop();
// Clips of a show that can be played: [{ start, len, url, name }]
async function playableClips(sh) {
  const out = [];
  for (const c of sh.clips || []) {
    try { const info = await loadClip(c.path); out.push({ start: c.start, len: info.duration, url: info.url, name: baseName(c.path) }); }
    catch { /* skipped: file missing or unreadable */ }
  }
  return out.sort((a, b) => a.start - b.start);
}

// Show clock: counts seconds, and keeps the narration (if any) playing at the same point.
function makeClock(audio) {
  const c = { playing: false, base: 0, t0: 0, end: Infinity, audio };
  const dur = () => (audio && isFinite(audio.duration) ? audio.duration : 0);
  c.time = () => (c.playing ? c.base + (performance.now() - c.t0) / 1000 : c.base);
  function sync(force) {
    if (!audio) return;
    const t = c.time();
    if (t < dur() - 0.05 || !dur()) {
      if (force || Math.abs(audio.currentTime - t) > 0.25) { try { audio.currentTime = t; } catch { /* not ready yet */ } }
      if (c.playing && audio.paused) audio.play().catch(() => {});
      if (!c.playing && !audio.paused) audio.pause();
    } else if (!audio.paused) audio.pause();
  }
  c.play = () => { if (c.playing) return; c.t0 = performance.now(); c.playing = true; sync(true); };
  c.pause = () => { c.base = c.time(); c.playing = false; if (audio) audio.pause(); };
  c.seek = (t) => { c.base = Math.max(0, Math.min(t, c.end)); c.t0 = performance.now(); sync(true); };
  // Called every screen frame. Lets the sound lead while it plays; returns 'end' when the show is over.
  c.tick = () => {
    if (!c.playing) return '';
    if (audio && !audio.paused && !audio.seeking) {
      if (Math.abs(audio.currentTime - c.time()) > 0.08) { c.base = audio.currentTime; c.t0 = performance.now(); }
    } else if (audio && audio.paused && c.time() < dur() - 0.05) sync(false);
    if (c.time() >= c.end) { c.base = c.end; c.playing = false; if (audio) audio.pause(); return 'end'; }
    return '';
  };
  audio && audio.addEventListener('loadedmetadata', () => sync(true));
  return c;
}

// ---------------- grid / list and shows ----------------
// S.view holds the item numbers shown right now (all images, one show, or images not in any show).
// S.sel holds selected item numbers. Shows store image keys, so they survive an Update.
const ALL = null, NONE = '__none';

function shows() { if (!S.col.shows) S.col.shows = []; return S.col.shows; }
function showById(id) { return shows().find((s) => s.id === id) || null; }
function save() { return zv.saveCollection(S.col); }

async function openCollection(id) {
  S.col = await zv.getCollection(id);
  S.sel.clear(); S.anchor = null; S.lastViewed = null; S.showId = ALL;
  show('grid');
  await loadPaths();
  render();
}

async function loadPaths() {
  const paths = await zv.cachePaths(S.col.items.map((i) => i.key));
  S.paths = new Map(paths.map((p) => [p.key, p]));
}

function buildView() {
  S.keyIdx = new Map(S.col.items.map((it, i) => [it.key, i]));
  S.inShows = new Map();
  for (const sh of shows()) for (const k of sh.items) {
    if (!S.inShows.has(k)) S.inShows.set(k, []);
    S.inShows.get(k).push(sh.name);
  }
  if (S.showId && S.showId !== NONE && !showById(S.showId)) S.showId = ALL;
  if (S.showId === ALL) S.view = S.col.items.map((_, i) => i);
  else if (S.showId === NONE) S.view = S.col.items.map((_, i) => i).filter((i) => !S.inShows.has(S.col.items[i].key));
  else S.view = showById(S.showId).items.map((k) => S.keyIdx.get(k)).filter((i) => i !== undefined);
}

function render() {
  buildView();
  renderShows();
  renderItems();
}

function renderShows() {
  const box = $('showList');
  box.innerHTML = '';
  const notIn = S.col.items.filter((it) => !S.inShows.has(it.key)).length;
  const row = (id, name, count, extra) => {
    const el = document.createElement('div');
    el.className = 'show' + (S.showId === id ? ' on' : '');
    el.innerHTML = '<span class="nm"></span><span class="ct"></span>';
    el.querySelector('.nm').textContent = name;
    el.querySelector('.ct').textContent = count;
    el.onclick = () => selectShow(id);
    if (extra) extra(el);
    box.appendChild(el);
    return el;
  };
  row(ALL, 'All images', S.col.items.length);
  row(NONE, 'Not in a show', notIn);
  if (shows().length) { const sep = document.createElement('div'); sep.className = 'show-sep'; box.appendChild(sep); }
  for (const sh of shows()) {
    row(sh.id, sh.name, sh.narration ? sh.items.length + ' ♪' : sh.items.length, (el) => {
      el.title = 'Double-click to play';
      for (const [cls, label, tip, fn] of [
        ['', '▶', 'Play this show', () => playShow(sh.id)],
        ['', '⏱', 'Timing and narration', () => Editor.open(sh.id)],
        ['', '✎', 'Rename', () => renameShow(sh.id)],
        ['del', '✕', 'Delete this show (images are not touched)', () => deleteShow(sh.id)]
      ]) {
        const b = document.createElement('button');
        b.className = 'act ' + cls; b.textContent = label; b.title = tip;
        b.onclick = (e) => { e.stopPropagation(); fn(); };
        el.appendChild(b);
      }
      el.ondblclick = () => playShow(sh.id);
      // Drop target for dragged images.
      el.addEventListener('dragover', (e) => { if (S.drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop'); if (S.drag) addToShow(sh.id, S.drag); S.drag = null; });
    });
  }
}

function folderOf(it) {
  const dir = it.path.slice(0, Math.max(it.path.lastIndexOf('\\'), it.path.lastIndexOf('/')));
  const root = S.col.source && S.col.source.folder;
  if (root && dir.toLowerCase().startsWith(root.toLowerCase())) return dir.slice(root.length).replace(/^[\\/]+/, '');
  return dir;
}

function renderItems() {
  const box = $('thumbs');
  const list = S.mode === 'list';
  box.classList.toggle('list', list);
  box.innerHTML = '';
  $('modeGrid').classList.toggle('on', !list);
  $('modeList').classList.toggle('on', list);
  $('sizeBox').classList.toggle('hidden', list);
  const inShow = S.showId !== ALL && S.showId !== NONE;
  $('removeFromShow').classList.toggle('hidden', !inShow);
  $('editShow').classList.toggle('hidden', !inShow);

  if (!S.view.length) {
    const msg = S.showId === NONE ? 'Every image is in at least one show.'
      : inShow ? 'This show is empty. Go to All images, select some, and use Add to show.' : 'No images in this collection.';
    box.innerHTML = `<div class="empty">${msg}</div>`;
    refreshSel();
    return;
  }
  const frag = document.createDocumentFragment();
  if (list) {
    const h = document.createElement('div');
    h.className = 'lhead';
    h.innerHTML = '<span></span><span>Name</span><span>Size</span><span>Folder</span><span>Shows</span>';
    frag.appendChild(h);
  }
  S.view.forEach((i, v) => {
    const it = S.col.items[i];
    const p = S.paths.get(it.key);
    const el = document.createElement('div');
    el.className = (list ? 'lrow' : 'tile') + ' item' + (p && p.ready ? '' : ' missing');
    el.dataset.i = i; el.dataset.v = v;
    el.draggable = true;
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async'; img.draggable = false;
    if (p && p.ready) img.src = fileUrl(p.thumb);
    const names = S.inShows.get(it.key) || [];
    if (list) {
      el.appendChild(img);
      for (const [cls, txt] of [['nm', it.name], ['dim', it.w ? `${it.w} × ${it.h}` : ''], ['fd', folderOf(it)], ['sh', names.join(', ')]]) {
        const c = document.createElement('span');
        c.className = 'c ' + cls; c.textContent = txt; c.title = txt;
        el.appendChild(c);
      }
    } else {
      const cap = document.createElement('div');
      cap.className = 'cap'; cap.textContent = it.name;
      el.append(img, cap);
      if (names.length && !inShow) {
        const b = document.createElement('span');
        b.className = 'badge'; b.textContent = names.length === 1 ? names[0] : names.length + ' shows';
        b.title = names.join(', ');
        el.appendChild(b);
      }
    }
    frag.appendChild(el);
  });
  box.appendChild(frag);
  refreshSel();
}

function refreshSel() {
  for (const t of $('thumbs').querySelectorAll('.item')) {
    const i = +t.dataset.i;
    t.classList.toggle('sel', S.sel.has(i));
    t.classList.toggle('last', S.lastViewed === i);
  }
  const n = S.sel.size;
  const inShow = S.showId !== ALL && S.showId !== NONE;
  const where = S.showId === ALL ? '' : S.showId === NONE ? ' not in a show' : ` in "${showById(S.showId).name}"`;
  $('gridInfo').textContent = `${S.view.length} images${where}` + (n ? ` · ${n} selected` : '') + ' · Click to select, double-click to view';
  $('viewBtn').textContent = n ? `View selected (${n})` : inShow ? 'Play show' : 'View all';
  $('viewBtn').disabled = !S.view.length;
  $('addToShow').disabled = !n;
  $('removeFromShow').disabled = !n;
}

// Selected items in the order they appear on screen.
function selectedInOrder() { return S.view.filter((i) => S.sel.has(i)); }

function selectShow(id) {
  if (S.showId === id) return;
  S.showId = id;
  S.sel.clear(); S.anchor = null;
  render();
  $('thumbs').scrollTop = 0;
}

// ----- show actions -----
async function newShow(withItems) {
  const name = await askText(withItems ? `Name for the new show (${withItems.length} images)` : 'Name for the new show', '');
  if (!name) return null;
  const sh = { id: newId(), name, items: [] };
  shows().push(sh);
  if (withItems) await addToShow(sh.id, withItems);
  else { await save(); render(); status(`Made the show "${name}". Select images and use Add to show, or drag them onto it.`); }
  return sh;
}

async function addToShow(id, indices) {
  const sh = showById(id);
  if (!sh || !indices.length) return;
  const have = new Set(sh.items);
  let added = 0;
  for (const i of indices) { const k = S.col.items[i].key; if (!have.has(k)) { sh.items.push(k); have.add(k); added++; } }
  await save();
  S.sel.clear(); S.anchor = null;
  render();
  const skipped = indices.length - added;
  status(`Added ${added} image${added === 1 ? '' : 's'} to "${sh.name}"` + (skipped ? ` (${skipped} already in it)` : '') + `. The show now has ${sh.items.length}.`);
}

async function removeFromShow() {
  const sh = showById(S.showId);
  if (!sh || !S.sel.size) return;
  const drop = new Set([...S.sel].map((i) => S.col.items[i].key));
  const before = sh.items.length;
  sh.items = sh.items.filter((k) => !drop.has(k));
  await save();
  S.sel.clear(); S.anchor = null;
  render();
  status(`Removed ${before - sh.items.length} image(s) from "${sh.name}". The images stay in the collection.`);
}

async function renameShow(id) {
  const sh = showById(id);
  const v = await askText('Rename show', sh.name);
  if (!v) return;
  sh.name = v;
  await save(); render();
}

async function deleteShow(id) {
  const sh = showById(id);
  if (!confirm(`Delete the show "${sh.name}"?\n\nThe images stay in the collection.`)) return;
  S.col.shows = shows().filter((s) => s.id !== id);
  await save();
  render();
  status(`Deleted the show "${sh.name}".`);
}

// A show with narration plays on its own with its timings; one without is clicked through as before.
async function playShow(id) {
  const sh = showById(id);
  const keys = sh.items.filter((k) => S.keyIdx.has(k));
  const list = keys.map((k) => S.keyIdx.get(k));
  if (!list.length) { status(`The show "${sh.name}" is empty.`); return; }
  if (!sh.narration && !(sh.clips && sh.clips.length)) { Viewer.open(list, 0); return; }
  let narr = null, msg = '';
  status(`Loading "${sh.name}"…`);
  if (sh.narration) {
    try { narr = await loadNarration(sh.narration); }
    catch (e) { msg = `Could not read the narration: ${e.message}. Playing without sound. `; }
  }
  const clips = await playableClips(sh);
  const missing = (sh.clips || []).length - clips.length;
  if (missing) msg += `${missing} clip${missing === 1 ? '' : 's'} could not be read and will be skipped.`;
  status(msg);
  Viewer.open(list, 0, { durs: keys.map((k) => lenOf(sh, k)), narr, clips });
}

// ----- pop-up menu -----
function popMenu(anchor, entries) {
  const m = $('menu');
  m.innerHTML = '';
  for (const e of entries) {
    if (e === 'sep') { const d = document.createElement('div'); d.className = 'sep'; m.appendChild(d); continue; }
    const b = document.createElement('button');
    b.textContent = e.label; b.disabled = !!e.disabled;
    b.onclick = () => { closeMenu(); e.fn(); };
    m.appendChild(b);
  }
  m.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
  m.style.top = (r.bottom + h + 8 < window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + 'px';
}
function closeMenu() { $('menu').classList.add('hidden'); }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) closeMenu(); }, true);
window.addEventListener('blur', closeMenu);

// ----- grid events -----
$('thumbs').addEventListener('click', (e) => {
  const t = e.target.closest('.item');
  if (!t) return;
  const i = +t.dataset.i, v = +t.dataset.v;
  if (e.shiftKey && S.anchor !== null) {
    const [a, b] = [Math.min(S.anchor, v), Math.max(S.anchor, v)];
    for (let k = a; k <= b; k++) S.sel.add(S.view[k]);
  } else {
    if (S.sel.has(i)) S.sel.delete(i); else S.sel.add(i);
    S.anchor = v;
  }
  refreshSel();
});
$('thumbs').addEventListener('dblclick', (e) => {
  const t = e.target.closest('.item');
  if (!t) return;
  const i = +t.dataset.i;
  if (S.sel.size > 1 && S.sel.has(i)) {
    const list = selectedInOrder();
    Viewer.open(list, list.indexOf(i));
  } else {
    Viewer.open(S.view.slice(), +t.dataset.v);
  }
});
$('thumbs').addEventListener('dragstart', (e) => {
  const t = e.target.closest('.item');
  if (!t) return;
  const i = +t.dataset.i;
  S.drag = S.sel.has(i) ? selectedInOrder() : [i];
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData('text/plain', `${S.drag.length} image(s)`);
});
$('thumbs').addEventListener('dragend', () => { S.drag = null; });

$('viewBtn').onclick = () => {
  if (!S.sel.size && S.showId !== ALL && S.showId !== NONE) { playShow(S.showId); return; }
  const list = S.sel.size ? selectedInOrder() : S.view.slice();
  Viewer.open(list, 0);
};
$('selAll').onclick = () => { S.view.forEach((i) => S.sel.add(i)); refreshSel(); };
$('selNone').onclick = () => { S.sel.clear(); refreshSel(); };
$('thumbSize').oninput = (e) => { document.documentElement.style.setProperty('--ts', e.target.value + 'px'); zv.setSettings({ thumbSize: +e.target.value }); };
$('modeGrid').onclick = () => setMode('grid');
$('modeList').onclick = () => setMode('list');
function setMode(m) { if (S.mode === m) return; S.mode = m; zv.setSettings({ viewMode: m }); renderItems(); }

$('newShow').onclick = () => newShow(S.sel.size ? selectedInOrder() : null);
$('addToShow').onclick = (e) => {
  const sel = selectedInOrder();
  const entries = shows().filter((sh) => sh.id !== S.showId).map((sh) => ({ label: `${sh.name}  (${sh.items.length})`, fn: () => addToShow(sh.id, sel) }));
  if (entries.length) entries.push('sep');
  entries.push({ label: 'New show…', fn: () => newShow(sel) });
  popMenu(e.currentTarget, entries);
};
$('removeFromShow').onclick = () => removeFromShow();
$('editShow').onclick = () => Editor.open(S.showId);
$('moreBtn').onclick = (e) => popMenu(e.currentTarget, [
  { label: S.sel.size ? `Save selection as new collection (${S.sel.size})…` : 'Save selection as new collection…', disabled: !S.sel.size, fn: saveSubset },
  { label: 'Update from folder (new or removed images)', fn: updateCol }
]);

window.addEventListener('keydown', (e) => {
  if (!S.col || $('grid').classList.contains('hidden') || !$('viewer').classList.contains('hidden') || !$('modal').classList.contains('hidden')) return;
  if (e.key === 'Delete' && S.showId !== ALL && S.showId !== NONE && S.sel.size) { e.preventDefault(); removeFromShow(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); $('selAll').onclick(); }
  else if (e.key === 'Escape') { closeMenu(); if (S.sel.size) { S.sel.clear(); refreshSel(); } }
});

async function saveSubset() {
  const name = await askText(`Name for the new collection (${S.sel.size} images)`, S.col.name + ' – selection');
  if (!name) return;
  const items = selectedInOrder().map((i) => ({ ...S.col.items[i] }));
  const col = { id: newId(), name, source: { ...S.col.source, subsetOf: S.col.id }, items };
  await zv.saveCollection(col);
  status(`Saved new collection "${name}" with ${items.length} images. It is on the Collections page.`);
}

async function updateCol() {
  if (S.busy) return;
  const col = S.col;
  let added = 0, removed = 0, changed = 0;
  if (col.source && col.source.folder && !col.source.subsetOf) {
    status('Checking folder for changes…');
    const found = (await zv.scan(col.source.folder, col.source.recursive)).files;
    if (!found.length && col.items.length && !confirm('No images were found in the folder (is the drive connected?).\n\nRemove all images from this collection anyway?')) { status('Update cancelled.'); return; }
    const byKey = new Map(col.items.map((i) => [i.key, i]));
    const byPath = new Map(col.items.map((i) => [i.path.toLowerCase(), i]));
    const rekey = new Map();   // edited files get a new key; shows follow them
    col.items = found.map((f) => {
      if (byKey.has(f.key)) return byKey.get(f.key);
      const old = byPath.get(f.path.toLowerCase());
      if (old) { rekey.set(old.key, f.key); changed++; return { path: f.path, name: f.name, key: f.key }; }
      added++;
      return { path: f.path, name: f.name, key: f.key };
    });
    const keys = new Set(col.items.map((i) => i.key));
    removed = byKey.size - col.items.length + added;
    for (const sh of shows()) {
      sh.items = [...new Set(sh.items.map((k) => rekey.get(k) || k))].filter((k) => keys.has(k));
      if (sh.dur) {   // image lengths follow edited files too
        const nd = {};
        for (const [k, d] of Object.entries(sh.dur)) { const nk = rekey.get(k) || k; if (keys.has(nk)) nd[nk] = d; }
        sh.dur = nd;
      }
    }
  }
  await buildCache(col);
  await save();
  await loadPaths();
  S.sel.clear(); S.anchor = null;
  render();
  if (added || removed || changed) status($('status').textContent + ` Folder changes: ${added} added, ${removed} removed, ${changed} edited.`);
}

// ---------------- show editor: image timing and narration ----------------
// The images sit end to end on a timeline (width = seconds). The gold lines between them are the
// slide changes; the narration's sound outline is drawn underneath on the same time scale.
const Editor = (() => {
  const tl = $('tl'), inner = $('tlInner'), ruler = $('tlRuler'), wave = $('tlWave');
  const imgs = $('tlImages'), lines = $('tlLines'), head = $('tlHead'), drop = $('tlDrop'), clipLane = $('tlClips');
  const E = { sh: null, sel: 0, pps: 40, narr: null, narrErr: '', audio: null, clock: makeClock(null),
    undo: [], redo: [], raf: 0, saveT: 0, blocks: [], lineEls: [], token: 0, lastT: -1, prevKey: null, nowIdx: -1, btn: '', selClip: -1, clipEls: [], nowClip: -1 };

  const keys = () => E.sh.items;
  const lens = () => keys().map((k) => lenOf(E.sh, k));
  function starts() { const st = []; let a = 0; for (const d of lens()) { st.push(a); a += d; } return { st, total: a }; }
  function setLen(k, v) { if (!E.sh.dur) E.sh.dur = {}; E.sh.dur[k] = Math.max(MIN_LEN, Math.round(v * 100) / 100); }
  const clips = () => E.sh.clips || (E.sh.clips = []);
  const clipEnd = () => clips().reduce((m, c) => Math.max(m, c.start + (c.len || 0)), 0);
  const endTime = () => Math.max(starts().total, E.narr ? E.narr.duration : 0, clipEnd());
  const ppsFromSlider = (v) => 4 * Math.pow(100, v / 100);           // 4 to 400 pixels per second
  const sliderFromPps = (p) => (100 * Math.log(p / 4)) / Math.log(100);
  const tAt = (cx) => Math.max(0, (cx - inner.getBoundingClientRect().left) / E.pps);
  const isOpen = () => !!E.sh;

  // ----- open / close -----
  async function open(id) {
    const sh = showById(id);
    if (!sh) return;
    if (!S.keyIdx) buildView();
    sh.items = sh.items.filter((k) => S.keyIdx.has(k));
    if (!sh.items.length) { status(`The show "${sh.name}" is empty. Add images to it first.`); return; }
    E.sh = sh; E.sel = 0; E.selClip = -1; E.undo = []; E.redo = []; E.prevKey = null; E.nowIdx = -1;
    show('editor');
    $('edTitle').textContent = sh.name;
    E.pps = ppsFromSlider(+$('edZoom').value);
    stopSound();
    E.clock = makeClock(null);
    build();
    tl.scrollLeft = 0;
    cancelAnimationFrame(E.raf);
    E.raf = requestAnimationFrame(tick);
    status(`Editing "${sh.name}": ${sh.items.length} images, ${fmtTime(starts().total)}.`);
    await setNarration(sh.narration || null);
  }

  async function close(stay) {
    if (!E.sh) return;
    cancelAnimationFrame(E.raf);
    stopSound();
    E.token++;
    clearTimeout(E.saveT);
    await save();
    const id = E.sh.id;
    E.sh = null;
    if (stay) return;
    show('grid');
    S.showId = id; S.sel.clear(); S.anchor = null;
    render();
  }

  function commit() { clearTimeout(E.saveT); E.saveT = setTimeout(() => save(), 400); }

  // ----- undo -----
  const snap = () => JSON.stringify({ items: E.sh.items, dur: E.sh.dur || {}, narration: E.sh.narration || null, clips: E.sh.clips || [] });
  function snapshot() { E.undo.push(snap()); if (E.undo.length > 200) E.undo.shift(); E.redo = []; }
  function restore(txt) {
    const o = JSON.parse(txt);
    const narrChanged = o.narration !== (E.sh.narration || null);
    E.sh.items = o.items; E.sh.dur = o.dur; E.sh.clips = o.clips || [];
    if (E.selClip >= E.sh.clips.length) E.selClip = -1;
    if (o.narration) E.sh.narration = o.narration; else delete E.sh.narration;
    E.sel = Math.min(E.sel, E.sh.items.length - 1);
    build(); commit();
    if (narrChanged) setNarration(o.narration);
  }
  function undo() { if (!E.undo.length) { status('Nothing to undo.'); return; } E.redo.push(snap()); restore(E.undo.pop()); status('Undone.'); }
  function redo() { if (!E.redo.length) return; E.undo.push(snap()); restore(E.redo.pop()); status('Redone.'); }

  // ----- narration -----
  function stopSound() {
    E.clock.pause();
    if (E.audio) { E.audio.pause(); E.audio.removeAttribute('src'); E.audio.load(); E.audio = null; }
  }
  async function setNarration(p) {
    const token = ++E.token;
    const t = E.clock.time();
    stopSound();
    E.narr = null; E.narrErr = '';
    E.clock = makeClock(null); E.clock.seek(t);
    place();
    if (!p) return;
    $('edNarrInfo').textContent = 'Reading the narration…';
    try {
      const n = await loadNarration(p);
      if (token !== E.token) return;
      E.narr = n;
      E.audio = new Audio(n.url);
      E.audio.preload = 'auto';
      E.clock = makeClock(E.audio);
      E.clock.end = endTime();
      E.clock.seek(t);
    } catch (e) {
      if (token !== E.token) return;
      E.narrErr = 'Could not read the narration: ' + e.message + '.';
    }
    place();
  }
  async function pickNarration() {
    const p = await zv.pickAudio();
    if (!p) return;
    snapshot();
    E.sh.narration = p;
    commit();
    await setNarration(p);
    if (E.narr) status(`Narration added (${fmtTime(E.narr.duration)}). Drag the gold lines to where each image should change, or use Fit to narration length first.`);
  }
  function removeNarration() {
    snapshot();
    delete E.sh.narration;
    commit();
    setNarration(null);
    status('Narration removed from the show. The sound file itself is not touched.');
  }

  function refreshNarr() {
    const p = E.sh.narration;
    $('edNarrName').textContent = p || 'none';
    $('edNarrName').title = p || '';
    $('edNarrPick').textContent = p ? 'Change…' : 'Import narration…';
    $('edNarrRemove').classList.toggle('hidden', !p);
    $('edFit').disabled = !E.narr;
    const info = $('edNarrInfo');
    info.classList.toggle('warn', !!E.narrErr);
    if (E.narrErr) { info.textContent = E.narrErr; return; }
    const { total } = starts();
    const n = keys().length;
    let t = `${n} image${n === 1 ? '' : 's'} run ${fmtTime(total)}`;
    if (E.narr) {
      const d = E.narr.duration - total;
      t = `Sound ${fmtTime(E.narr.duration)} · ` + t + (Math.abs(d) < 0.05 ? ' · they end together'
        : d > 0 ? ` · images end ${d.toFixed(1)} s before the sound` : ` · images run ${(-d).toFixed(1)} s past the sound`);
    }
    info.textContent = t;
  }

  // ----- drawing -----
  function build() {
    imgs.innerHTML = ''; lines.innerHTML = '';
    const n = keys().length;
    E.blocks = keys().map((k, i) => {
      const it = S.col.items[S.keyIdx.get(k)];
      const p = S.paths.get(k);
      const b = document.createElement('div');
      b.className = 'blk'; b.dataset.i = i; b.title = it.name;
      if (p && p.ready) b.style.backgroundImage = `url("${fileUrl(p.thumb)}")`;
      b.innerHTML = '<span class="no"></span><div class="lab"></div>';
      b.querySelector('.no').textContent = i + 1;
      b.querySelector('.lab').textContent = it.name;
      imgs.appendChild(b);
      return b;
    });
    E.lineEls = [];
    for (let i = 1; i <= n; i++) {
      const l = document.createElement('div');
      l.className = 'cl' + (i === n ? ' end' : '');
      l.dataset.i = i;
      l.title = i === n ? 'End of the last image: drag to change its length' : 'Slide change: drag to move it (Shift+drag moves all later images too)';
      lines.appendChild(l);
      E.lineEls.push(l);
    }
    E.nowIdx = -1;
    buildClips();
    place();
  }

  // ----- video clips: their own lane, placed at a start time, as long as the clip -----
  function buildClips() {
    clipLane.innerHTML = '';
    E.nowClip = -1;
    E.clipEls = clips().map((c, i) => {
      const b = document.createElement('div');
      b.className = 'cblk'; b.dataset.c = i;
      b.innerHTML = '<img alt="" /><div class="ct"><b></b><span></span></div>';
      b.querySelector('b').textContent = baseName(c.path);
      b.title = c.path;
      clipLane.appendChild(b);
      loadClip(c.path).then((info) => {
        if (info.thumb) b.querySelector('img').src = info.thumb;
        if (Math.abs((c.len || 0) - info.duration) > 0.01) { c.len = info.duration; place(); commit(); }
      }).catch((e) => {
        b.classList.add('bad');
        b.title = c.path + '\nCould not read this clip: ' + e.message;
        b.querySelector('span').textContent = 'cannot be read';
      });
      return b;
    });
    $('tlNoClip').classList.toggle('hidden', clips().length > 0);
  }
  function placeClips() {
    E.clipEls.forEach((b, i) => {
      const c = clips()[i];
      const len = c.len || 2;
      b.style.left = c.start * E.pps + 'px';
      b.style.width = Math.max(14, len * E.pps - 2) + 'px';
      b.classList.toggle('sel', i === E.selClip);
      if (!b.classList.contains('bad')) b.querySelector('span').textContent = `${fmtTime(c.start)} · ${len.toFixed(1)} s`;
    });
    $('edClipRemove').classList.toggle('hidden', E.selClip < 0);
  }
  function selectClip(i) {
    E.selClip = i;
    placeClips();
    if (i >= 0) { const c = clips()[i]; status(`Clip ${baseName(c.path)}: starts ${fmtTime(c.start)}, runs ${(c.len || 0).toFixed(1)} s. Drag to move it; Delete takes it off.`); }
  }
  async function addClips() {
    const paths = await zv.pickVideos();
    if (!paths || !paths.length) return;
    let t = E.clock.time(), added = 0;
    const bad = [];
    for (const p of paths) {
      try {
        const info = await loadClip(p);
        if (!added) snapshot();
        clips().push({ path: p, start: Math.round(t * 100) / 100, len: info.duration });
        t += info.duration;
        added++;
      } catch (e) { bad.push(baseName(p) + ' (' + e.message + ')'); }
    }
    if (added) { E.selClip = clips().length - 1; build(); commit(); }
    status((added ? `Added ${added} clip${added === 1 ? '' : 's'} at the play line. ` : '') + (bad.length ? 'Could not use: ' + bad.join(', ') : ''));
  }
  function removeClip() {
    if (E.selClip < 0) return;
    snapshot();
    const c = clips().splice(E.selClip, 1)[0];
    E.selClip = -1;
    build(); commit();
    status(`Took ${baseName(c.path)} off the timeline. The video file itself is not touched.`);
  }

  function place() {
    const { st, total } = starts();
    const L = lens(), pps = E.pps;
    E.blocks.forEach((b, i) => {
      b.style.left = st[i] * pps + 'px';
      b.style.width = Math.max(2, L[i] * pps - 2) + 'px';
      b.classList.toggle('sel', i === E.sel);
    });
    E.lineEls.forEach((l, j) => { const i = j + 1; l.style.left = (i < st.length ? st[i] : total) * pps + 'px'; });
    inner.style.width = endTime() * pps + 240 + 'px';
    placeClips();
    $('tlNoWave').classList.toggle('hidden', !!E.narr || !!E.narrErr);
    E.clock.end = endTime();
    E.lastT = -1;
    draw(); detail(); refreshNarr();
  }

  function canvas(c, W, H) {
    const dpr = window.devicePixelRatio || 1;
    c.style.left = tl.scrollLeft + 'px';
    c.style.width = W + 'px';
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  }
  function draw() { drawRuler(); drawWave(); }
  function drawRuler() {
    const W = tl.clientWidth, x0 = tl.scrollLeft, pps = E.pps;
    const g = canvas(ruler, W, 24);
    g.fillStyle = '#16171c'; g.fillRect(0, 0, W, 24);
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * pps >= 70) || 600;
    const minor = step / 5;
    const tA = x0 / pps, tB = (x0 + W) / pps;
    g.strokeStyle = '#4c4f58'; g.lineWidth = 1;
    if (minor * pps >= 6) {
      g.beginPath();
      for (let k = Math.ceil(tA / minor); k * minor <= tB; k++) { const x = Math.round(k * minor * pps - x0) + 0.5; g.moveTo(x, 18); g.lineTo(x, 24); }
      g.stroke();
    }
    g.fillStyle = '#a8aab2'; g.font = '11px "Segoe UI", sans-serif'; g.textBaseline = 'top';
    g.beginPath();
    for (let k = Math.ceil(tA / step); k * step <= tB; k++) {
      const t = k * step, x = Math.round(t * pps - x0) + 0.5;
      g.moveTo(x, 9); g.lineTo(x, 24);
      g.fillText(fmtTime(t, step < 1), x + 4, 4);
    }
    g.stroke();
  }
  function drawWave() {
    const W = tl.clientWidth, H = 124, x0 = tl.scrollLeft, pps = E.pps;
    const g = canvas(wave, W, H);
    g.fillStyle = '#111216'; g.fillRect(0, 0, W, H);
    if (!E.narr) return;
    const { peaks, rate, duration } = E.narr;
    const mid = H / 2, now = E.clock.time();
    const xEnd = Math.min(W, Math.ceil(duration * pps - x0));
    g.fillStyle = '#1c1e24'; g.fillRect(0, mid, Math.max(0, xEnd), 1);
    for (let x = Math.max(0, -x0); x < xEnd; x++) {
      const t0 = (x0 + x) / pps;
      const a = Math.floor(t0 * rate), b = Math.max(a + 1, Math.ceil(((x0 + x + 1) / pps) * rate));
      let m = 0;
      for (let i = a; i < b && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
      const h = Math.max(0.5, Math.pow(m, 0.75) * (mid - 6));
      g.fillStyle = t0 < now ? '#c99a5a' : '#6e717b';
      g.fillRect(x, mid - h, 1, h * 2);
    }
  }

  function detail() {
    const n = keys().length;
    E.sel = Math.max(0, Math.min(E.sel, n - 1));
    const i = E.sel, k = keys()[i];
    const it = S.col.items[S.keyIdx.get(k)];
    if (E.prevKey !== k) {
      E.prevKey = k;
      const p = S.paths.get(k);
      $('edPrev').style.backgroundImage = p && p.ready ? `url("${fileUrl(p.preview)}")` : '';
    }
    const { st } = starts();
    const L = lens();
    $('edName').textContent = `${i + 1} of ${n}  ·  ${it.name}`;
    $('edWhere').textContent = `Shows from ${fmtTime(st[i])} to ${fmtTime(st[i] + L[i])}`;
    if (document.activeElement !== $('edLen')) $('edLen').value = L[i];
    $('edHere').disabled = i === 0;
  }

  function select(i) {
    E.sel = Math.max(0, Math.min(i, keys().length - 1));
    E.blocks.forEach((b, j) => b.classList.toggle('sel', j === E.sel));
    detail();
    const b = E.blocks[E.sel];
    if (b) {
      const l = b.offsetLeft, r = l + b.offsetWidth;
      if (l < tl.scrollLeft) tl.scrollLeft = l - 20;
      else if (r > tl.scrollLeft + tl.clientWidth) tl.scrollLeft = Math.min(l - 20, r - tl.clientWidth + 20);
    }
  }

  // Runs every screen frame while the editor is open: play line, clock and the current image.
  function tick() {
    E.raf = requestAnimationFrame(tick);
    E.clock.tick();
    const t = E.clock.time();
    head.style.left = t * E.pps + 'px';
    const d = Math.round(t * 10);
    if (d !== E.lastT) {
      E.lastT = d;
      $('edClock').textContent = fmtTime(t) + ' / ' + fmtTime(endTime());
      const { st } = starts();
      let now = 0;
      while (now + 1 < st.length && st[now + 1] <= t) now++;
      if (t >= starts().total) now = -1;
      if (now !== E.nowIdx) {
        if (E.blocks[E.nowIdx]) E.blocks[E.nowIdx].classList.remove('now');
        if (E.blocks[now]) E.blocks[now].classList.add('now');
        E.nowIdx = now;
      }
      if (E.narr) drawWave();
      let nc = -1;
      clips().forEach((c, i) => { if (t >= c.start && t < c.start + (c.len || 0)) nc = i; });
      if (nc !== E.nowClip) {
        if (E.clipEls[E.nowClip]) E.clipEls[E.nowClip].classList.remove('now');
        if (E.clipEls[nc]) E.clipEls[nc].classList.add('now');
        E.nowClip = nc;
      }
    }
    const btn = E.clock.playing ? '❚❚ Pause' : '▶ Play';
    if (btn !== E.btn) { E.btn = btn; $('edPlay').textContent = btn; }
    if (E.clock.playing) {
      const x = t * E.pps;
      if (x > tl.scrollLeft + tl.clientWidth - 40 || x < tl.scrollLeft) tl.scrollLeft = Math.max(0, x - 80);
    }
  }

  function togglePlay() {
    if (E.clock.playing) { E.clock.pause(); return; }
    E.clock.end = endTime();
    if (E.clock.time() >= E.clock.end - 0.05) E.clock.seek(0);
    E.clock.play();
  }

  // ----- actions -----
  // M / Start here: the selected image starts at the play line; it keeps its length and later images move along.
  function startHere() {
    const i = E.sel, n = keys().length;
    if (i <= 0) { status('The first image always starts at 0:00. Select a later image, then press M at the moment it should appear.'); return; }
    const { st } = starts();
    const t = E.clock.time();
    if (t < st[i - 1] + MIN_LEN) { status(`Image ${i + 1} must start after ${fmtTime(st[i - 1] + MIN_LEN)}, when image ${i} has had at least ${MIN_LEN} s. Move the play line later first.`); return; }
    snapshot();
    setLen(keys()[i - 1], t - st[i - 1]);
    status(`Image ${i + 1} now starts at ${fmtTime(t)}. Later images moved along with it.`);
    place();
    select(i + 1 < n ? i + 1 : i);
    commit();
  }
  async function playFrom(i) {
    E.clock.pause();
    const list = keys().map((k) => S.keyIdx.get(k));
    const cl = await playableClips(E.sh);
    Viewer.open(list, i, { durs: lens(), narr: E.narr, clips: cl, onClose: (t) => E.clock.seek(t) });
  }
  function setLength() {
    const v = parseFloat($('edLen').value);
    if (!(v > 0)) { detail(); return; }
    snapshot();
    setLen(keys()[E.sel], v);
    place(); commit();
    status(`Image ${E.sel + 1} now shows for ${lenOf(E.sh, keys()[E.sel])} s. The show runs ${fmtTime(starts().total)}.`);
  }
  function setAll() {
    const v = parseFloat($('edAllLen').value);
    if (!(v > 0)) return;
    snapshot();
    for (const k of keys()) setLen(k, v);
    place(); commit();
    status(`All ${keys().length} images now show for ${Math.max(MIN_LEN, v)} s each. The show runs ${fmtTime(starts().total)}.`);
  }
  function fit() {
    if (!E.narr) return;
    const { total } = starts();
    const f = E.narr.duration / total;
    snapshot();
    for (const k of keys()) setLen(k, lenOf(E.sh, k) * f);
    place(); commit();
    status(`Spread the ${keys().length} images over the narration (${fmtTime(E.narr.duration)}); each length was multiplied by ${f.toFixed(2)}. Now the show runs ${fmtTime(starts().total)}.`);
  }
  async function cueList() {
    const { st, total } = starts();
    const L = lens(), sh = E.sh;
    const head = ['#', 'Start', 'Length', 'Image'];
    const rows = keys().map((k, i) => [String(i + 1), fmtTime(st[i]), L[i].toFixed(1) + ' s', S.col.items[S.keyIdx.get(k)].name]);
    const w = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
    const line = (r) => r.map((v, c) => (c === 3 ? v : v.padEnd(w[c]))).join('   ');
    const text = [
      `Show: ${sh.name}`,
      `Collection: ${S.col.name}`,
      `Images: ${rows.length}, running ${fmtTime(total)}`,
      `Narration: ${sh.narration ? sh.narration + (E.narr ? ` (${fmtTime(E.narr.duration)})` : '') : 'none yet'}`,
      `Saved by Zview ${S.info.version} on ${new Date().toLocaleString()}`,
      '',
      line(head),
      ...rows.map(line),
      '',
      `End      ${fmtTime(total)}`,
      ...(clips().length ? ['', 'Video clips (play full screen instead of the image):',
        ...clips().slice().sort((a, b) => a.start - b.start).map((c) => `   ${fmtTime(c.start)} to ${fmtTime(c.start + (c.len || 0))}   ${baseName(c.path)}`)] : [])
    ].join('\n') + '\n';
    const safe = sh.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Show';
    const p = await zv.saveText(`${safe} cue list.txt`, text);
    status(p ? `Saved the cue list (${rows.length} images, ${fmtTime(total)}) to ${p}` : 'Cue list not saved.');
  }

  // ----- mouse on the timeline -----
  tl.addEventListener('scroll', () => draw());
  window.addEventListener('resize', () => { if (E.sh) draw(); });
  tl.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey) {
      const x = e.clientX - tl.getBoundingClientRect().left;
      const t = (tl.scrollLeft + x) / E.pps;
      zoomTo(E.pps * Math.pow(1.0015, -e.deltaY));
      tl.scrollLeft = t * E.pps - x;
      draw();
    } else tl.scrollLeft += e.deltaY + e.deltaX;
  }, { passive: false });
  function zoomTo(p) {
    E.pps = Math.max(4, Math.min(400, p));
    $('edZoom').value = sliderFromPps(E.pps);
    place();
  }
  $('edZoom').oninput = (e) => {
    const W = tl.clientWidth, tc = (tl.scrollLeft + W / 2) / E.pps;
    zoomTo(ppsFromSlider(+e.target.value));
    tl.scrollLeft = tc * E.pps - W / 2;
    draw();
  };

  function follow(el, id, move, end) {
    el.setPointerCapture(id);
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      end(ev);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  function edgeScroll(ev) {
    const r = tl.getBoundingClientRect();
    if (ev.clientX > r.right - 30) tl.scrollLeft += 20;
    else if (ev.clientX < r.left + 30) tl.scrollLeft -= 20;
  }

  tl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !E.sh) return;
    const line = e.target.closest('.cl');
    const blk = e.target.closest('.blk');
    const cb = e.target.closest('.cblk');
    if (cb) {
      // Move a clip along the timeline. It snaps to the play line and to slide changes.
      e.preventDefault();
      const i = +cb.dataset.c, c = clips()[i];
      const grab = tAt(e.clientX) - c.start, from = c.start;
      let moved = false;
      selectClip(i);
      snapshot();
      follow(cb, e.pointerId, (ev) => {
        moved = true;
        cb.classList.add('drag');
        edgeScroll(ev);
        let t = Math.max(0, tAt(ev.clientX) - grab);
        const marks = [E.clock.time(), ...starts().st];
        for (const m of marks) if (Math.abs(t - m) * E.pps < 8) { t = m; break; }
        c.start = Math.round(t * 100) / 100;
        place();
        status(`Clip ${baseName(c.path)} starts at ${fmtTime(c.start)}`);
      }, () => {
        cb.classList.remove('drag');
        if (moved && c.start !== from) commit(); else E.undo.pop();
      });
      return;
    }
    if (line) {
      // Move one slide change. The images either side share the time; with Shift, later images move along instead.
      e.preventDefault();
      const i = +line.dataset.i, n = keys().length;
      const { st } = starts();
      const L = lens();
      const kA = keys()[i - 1], kB = i < n ? keys()[i] : null;
      const startA = st[i - 1], endB = kB ? st[i] + L[i] : 0;
      let moved = false;
      snapshot();
      line.classList.add('on');
      follow(line, e.pointerId, (ev) => {
        moved = true;
        edgeScroll(ev);
        let t = tAt(ev.clientX);
        const now = E.clock.time();
        if (Math.abs(t - now) * E.pps < 8) t = now;                // snaps to the play line
        if (kB && !ev.shiftKey) {
          t = Math.min(endB - MIN_LEN, Math.max(startA + MIN_LEN, t));
          setLen(kA, t - startA); setLen(kB, endB - t);
        } else setLen(kA, Math.max(MIN_LEN, t - startA));
        place();
        status(i < n ? `Image ${i + 1} starts at ${fmtTime(starts().st[i])}` : `The show ends at ${fmtTime(starts().total)}`);
      }, () => {
        line.classList.remove('on');
        if (moved) commit(); else E.undo.pop();
      });
      return;
    }
    if (blk) {
      // Click selects; drag sideways changes the order.
      const i = +blk.dataset.i, x0 = e.clientX;
      let dragging = false, dest = -1;
      select(i);
      if (E.selClip >= 0) selectClip(-1);
      follow(blk, e.pointerId, (ev) => {
        if (!dragging && Math.abs(ev.clientX - x0) < 6) return;
        dragging = true;
        blk.classList.add('drag');
        edgeScroll(ev);
        const t = tAt(ev.clientX);
        const { st, total } = starts();
        const L = lens();
        dest = st.length;
        for (let j = 0; j < st.length; j++) if (t < st[j] + L[j] / 2) { dest = j; break; }
        drop.classList.remove('hidden');
        drop.style.left = (dest < st.length ? st[dest] : total) * E.pps + 'px';
      }, () => {
        blk.classList.remove('drag');
        drop.classList.add('hidden');
        if (!dragging || dest < 0 || dest === i || dest === i + 1) return;
        snapshot();
        const k = keys().splice(i, 1)[0];
        const to = dest > i ? dest - 1 : dest;
        keys().splice(to, 0, k);
        E.sel = to;
        build(); commit();
        status(`Moved image to position ${to + 1}. Its length stays ${lenOf(E.sh, k)} s.`);
      });
      return;
    }
    // Anywhere else (ruler, sound track): move the play line, and keep following while the button is held.
    E.clock.seek(tAt(e.clientX));
    E.lastT = -1;
    follow(tl, e.pointerId, (ev) => { E.clock.seek(tAt(ev.clientX)); E.lastT = -1; }, () => {});
  });
  tl.addEventListener('dblclick', (e) => { const b = e.target.closest('.blk'); if (b) playFrom(+b.dataset.i); });

  // ----- buttons and keys -----
  $('edBack').onclick = () => close();
  $('edPlay').onclick = () => togglePlay();
  $('edUndo').onclick = () => undo();
  $('edCues').onclick = () => cueList();
  $('edShow').onclick = () => playFrom(E.sel);
  $('edFromHere').onclick = () => playFrom(E.sel);
  $('edHere').onclick = () => startHere();
  $('edNarrPick').onclick = () => pickNarration();
  $('edNarrRemove').onclick = () => removeNarration();
  $('edLen').onchange = () => setLength();
  $('edAllApply').onclick = () => setAll();
  $('edFit').onclick = () => fit();
  $('edClipAdd').onclick = () => addClips();
  $('edClipRemove').onclick = () => removeClip();
  // Buttons give focus back so Space always means play/pause.
  $('editor').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });

  window.addEventListener('keydown', (e) => {
    if (!E.sh || !$('viewer').classList.contains('hidden') || !$('modal').classList.contains('hidden')) return;
    const typing = e.target.tagName === 'INPUT' && e.target.type !== 'range';
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (e.key === 'z' || e.key === 'Z')) { if (typing) return; e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && (e.key === 'y' || e.key === 'Y')) { if (typing) return; e.preventDefault(); redo(); return; }
    if (typing) { if (e.key === 'Enter') e.target.blur(); return; }
    switch (e.key) {
      case ' ': togglePlay(); break;
      case 'm': case 'M': startHere(); break;
      case 'ArrowRight': select(E.sel + 1); break;
      case 'ArrowLeft': select(E.sel - 1); break;
      case 'Home': E.clock.seek(0); tl.scrollLeft = 0; break;
      case 'Enter': playFrom(E.sel); break;
      case 'Delete': if (E.selClip >= 0) removeClip(); else return; break;
      default: return;
    }
    e.preventDefault();
  });

  return { open, close, isOpen };
})();

// ---------------- viewer ----------------
const Viewer = (() => {
  const v = $('viewer'), stage = $('stage');
  const V = { open: false, list: [], pos: 0, slots: new Map(), z: 1, mx: 0, my: 0, cur: null, snap: true, keep: false, raf: 0, wasFull: false, idleT: 0, hintT: 0, loadToken: 0, timed: null };
  const ZOOM_MAX_NATIVE = 4;  // up to 4 screen pixels per image pixel
  const EDGE = 0.03;          // small margin so the image edge is reached before the screen edge

  const n = () => V.list.length;
  const wrap = (p) => ((p % n()) + n()) % n();
  const itemAt = (p) => S.col.items[V.list[wrap(p)]];

  function makeSlot(p) {
    const it = itemAt(p);
    const el = document.createElement('div');
    el.className = 'layer';
    const pv = document.createElement('img');
    const full = document.createElement('img');
    full.className = 'full';
    el.append(pv, full);
    stage.appendChild(el);
    const slot = { p, it, el, pv, full, w: it.w || 0, h: it.h || 0, ready: false, missing: false, started: false };
    const cp = S.paths.get(it.key);
    if (cp && cp.ready) {
      pv.onload = () => { if (!slot.w) { slot.w = pv.naturalWidth; slot.h = pv.naturalHeight; } };
      pv.src = fileUrl(cp.preview);
    }
    return slot;
  }

  function loadFull(slot) {
    if (slot.started) return Promise.resolve();
    slot.started = true;
    slot.full.src = fileUrl(slot.it.path);
    return slot.full.decode().then(() => {
      slot.ready = true;
      slot.w = slot.full.naturalWidth; slot.h = slot.full.naturalHeight;
      slot.el.classList.add('ready');
    }).catch(() => { slot.missing = true; }).finally(() => { if (slot.p === V.pos) hud(); });
  }

  function release(slot) {
    slot.pv.src = ''; slot.full.src = '';
    slot.el.remove();
  }

  // Timed shows: which image belongs at time t, and moving the show clock with clicks and keys.
  function posAt(t) {
    const st = V.timed.starts;
    let i = 0;
    while (i + 1 < st.length && st[i + 1] <= t + 1e-6) i++;
    return i;
  }
  function jump(p) {
    const T = V.timed;
    if (T) {
      const q = wrap(p);
      T.clock.seek(T.starts[q]);
      if (T.ended) { T.ended = false; T.clock.play(); }
      timeHud(true);
    }
    go(p);
  }
  // While a clip's time is running it plays full screen (no sound) over the image.
  function clipFrame(T) {
    const vid = $('vClip');
    const t = T.clock.time();
    let c = null;
    for (const k of T.clips) if (t >= k.start && t < k.start + k.len) c = k;
    if (c !== T.clip) {
      T.clip = c;
      if (c) {
        if (vid.getAttribute('src') !== c.url) vid.src = c.url;
        vid.currentTime = t - c.start;
        vid.classList.remove('hidden');
        $('hudName').textContent = c.name;
      } else {
        vid.pause();
        vid.classList.add('hidden');
        hud();
      }
    }
    if (!c) return;
    const want = t - c.start;
    if (!vid.seeking && Math.abs(vid.currentTime - want) > 0.3) vid.currentTime = want;
    if (T.clock.playing && vid.paused) vid.play().catch(() => {});
    if (!T.clock.playing && !vid.paused) vid.pause();
  }
  function stopClip() {
    const vid = $('vClip');
    vid.pause(); vid.removeAttribute('src'); vid.load(); vid.classList.add('hidden');
  }

  function togglePlay() {
    const T = V.timed;
    if (!T) return;
    if (T.clock.playing) T.clock.pause();
    else { if (T.ended) { T.ended = false; T.clock.seek(0); go(0); } T.clock.play(); }
    timeHud(true);
  }
  function timeHud(force) {
    const T = V.timed;
    const t = T.clock.time();
    const d = Math.round(t * 10);
    if (!force && d === T.shown) return;
    T.shown = d;
    $('hudTime').textContent = fmtTime(t) + ' / ' + fmtTime(T.end) + (T.ended ? ' · end' : T.clock.playing ? '' : ' · paused');
    $('hudPlay').textContent = T.clock.playing ? 'Pause' : 'Play';
  }

  function go(p) {
    V.pos = wrap(p);
    const want = [V.pos, V.pos + 1, V.pos + 2, V.pos - 1].map(wrap);
    const wantSet = new Set(want);
    for (const [k, s] of V.slots) if (!wantSet.has(k)) { release(s); V.slots.delete(k); }
    for (const k of want) if (!V.slots.has(k)) V.slots.set(k, makeSlot(k));
    for (const [k, s] of V.slots) s.el.classList.toggle('on', k === V.pos);
    if (!V.keep) V.z = 1;
    V.snap = true;
    S.lastViewed = V.list[V.pos];
    hud();
    // Current image first, then get the next ones ready.
    const token = ++V.loadToken;
    loadFull(V.slots.get(V.pos)).then(async () => {
      for (const k of want.slice(1)) {
        if (token !== V.loadToken) return;
        const s = V.slots.get(k);
        if (s) await loadFull(s);
      }
    });
  }

  function hud() {
    const s = V.slots.get(V.pos);
    if (!s) return;
    $('hudName').textContent = s.it.name;
    $('hudPos').textContent = `${V.pos + 1} / ${n()}`;
    $('hudNote').textContent = s.missing ? 'Could not load the original – showing preview' : (s.ready ? '' : 'Loading full resolution…');
    $('hudKeep').classList.toggle('on', V.keep);
  }

  function frame(ts) {
    V.raf = requestAnimationFrame(frame);
    if (V.timed) {
      const T = V.timed;
      if (T.clock.tick() === 'end') T.ended = true;
      const p = posAt(T.clock.time());
      if (p !== V.pos) go(p);
      clipFrame(T);
      timeHud(false);
    }
    const s = V.slots.get(V.pos);
    if (!s || !s.w) return;
    const W = stage.clientWidth, H = stage.clientHeight;
    const fit = Math.min(W / s.w, H / s.h);
    const zmax = Math.max(1, ZOOM_MAX_NATIVE / fit);
    if (V.z > zmax) V.z = zmax;
    const sc = fit * V.z;
    const dw = s.w * sc, dh = s.h * sc;
    const fx = Math.min(1, Math.max(0, (V.mx - W * EDGE) / (W * (1 - 2 * EDGE))));
    const fy = Math.min(1, Math.max(0, (V.my - H * EDGE) / (H * (1 - 2 * EDGE))));
    const tx = dw > W ? (W - dw) * fx : (W - dw) / 2;
    const ty = dh > H ? (H - dh) * fy : (H - dh) / 2;
    const now = ts || performance.now();
    const dt = V.last ? Math.min(64, now - V.last) : 16;
    V.last = now;
    if (V.snap || !V.cur) { V.cur = { w: dw, h: dh, x: tx, y: ty }; V.snap = false; }
    else {
      const k = 1 - Math.pow(1 - 0.35, dt / 16.7);
      V.cur.w += (dw - V.cur.w) * k; V.cur.h += (dh - V.cur.h) * k;
      V.cur.x += (tx - V.cur.x) * k; V.cur.y += (ty - V.cur.y) * k;
      if (Math.abs(dw - V.cur.w) < 0.3) { V.cur.w = dw; V.cur.h = dh; }
      if (Math.abs(tx - V.cur.x) < 0.3) V.cur.x = tx;
      if (Math.abs(ty - V.cur.y) < 0.3) V.cur.y = ty;
    }
    const st = s.el.style;
    const w = V.cur.w.toFixed(1) + 'px', h = V.cur.h.toFixed(1) + 'px', tr = `translate(${V.cur.x.toFixed(1)}px, ${V.cur.y.toFixed(1)}px)`;
    if (st.width !== w) st.width = w;
    if (st.height !== h) st.height = h;
    if (st.transform !== tr) st.transform = tr;
    const pct = Math.round(sc * 100);
    if (V.pct !== pct) { V.pct = pct; $('hudZoom').textContent = pct + '%'; }
  }

  function wake() {
    v.classList.remove('idle');
    clearTimeout(V.idleT);
    V.idleT = setTimeout(() => v.classList.add('idle'), 1500);
  }

  // timed (optional): { durs: seconds per image, narr: loaded narration or null, onClose(t) }
  async function open(list, start, timed) {
    if (!list.length) return;
    V.list = list; V.open = true; V.cur = null; V.last = 0;
    V.timed = null;
    if (timed) {
      const starts = [];
      let acc = 0;
      for (const d of timed.durs) { starts.push(acc); acc += d; }
      const audio = timed.narr ? new Audio(timed.narr.url) : null;
      const clock = makeClock(audio);
      const clips = timed.clips || [];
      clock.end = Math.max(acc, timed.narr ? timed.narr.duration : 0, ...clips.map((c) => c.start + c.len));
      V.timed = { starts, end: clock.end, audio, clock, clips, clip: null, ended: false, shown: -1, onClose: timed.onClose };
      clock.seek(starts[start || 0]);
      clock.play();
    }
    $('hudPlay').classList.toggle('hidden', !V.timed);
    $('hudTime').classList.toggle('hidden', !V.timed);
    $('hint').textContent = V.timed
      ? 'Plays on its own · Space: pause · Wheel: zoom · Left click: next · Right click: previous · Esc or middle click: back'
      : 'Wheel: zoom · Move: look around · Left click: next · Right click: previous · Esc or middle click: back';
    if (V.timed) timeHud(true);
    v.classList.remove('hidden');
    const rect = stage.getBoundingClientRect();
    V.mx = rect.width / 2; V.my = rect.height / 2;
    const full = S.info.settings.fullscreenViewer !== false;
    V.wasFull = full ? await zv.fullscreen(true) : false;
    go(start || 0);
    cancelAnimationFrame(V.raf);
    V.raf = requestAnimationFrame(frame);
    $('hint').classList.remove('gone');
    clearTimeout(V.hintT);
    V.hintT = setTimeout(() => $('hint').classList.add('gone'), 3500);
    wake();
  }

  function close() {
    if (!V.open) return;
    V.open = false;
    V.loadToken++;
    cancelAnimationFrame(V.raf);
    for (const s of V.slots.values()) release(s);
    V.slots.clear();
    v.classList.add('hidden');
    if (V.wasFull) zv.fullscreen(false);
    if (V.timed) {
      const T = V.timed;
      V.timed = null;
      const t = T.clock.time();
      T.clock.pause();
      if (T.audio) { T.audio.pause(); T.audio.removeAttribute('src'); T.audio.load(); }
      stopClip();
      if (T.onClose) T.onClose(t);
    }
    refreshSel();
    const t = $('thumbs').querySelector(`.item[data-i="${S.lastViewed}"]`);
    if (t) t.scrollIntoView({ block: 'nearest' });
  }

  function zoomBy(f) {
    const s = V.slots.get(V.pos);
    if (!s || !s.w) return;
    const fit = Math.min(stage.clientWidth / s.w, stage.clientHeight / s.h);
    V.z = Math.min(Math.max(1, ZOOM_MAX_NATIVE / fit), Math.max(1, V.z * f));
  }
  function actualPixels() {
    const s = V.slots.get(V.pos);
    if (!s || !s.w) return;
    const fit = Math.min(stage.clientWidth / s.w, stage.clientHeight / s.h);
    V.z = Math.max(1, 1 / fit);
  }

  v.addEventListener('pointermove', (e) => { V.mx = e.clientX; V.my = e.clientY; wake(); });
  v.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.pow(1.0018, -e.deltaY)); wake(); }, { passive: false });
  // mousedown fires for every button press; pointerdown can miss the wheel button
  // when another button or a tiny wheel turn is involved, which made middle click unreliable.
  v.addEventListener('mousedown', (e) => {
    if (!V.open || e.target.closest('.hudbtn')) return;
    if (e.button === 1) { e.preventDefault(); close(); }
    else if (e.button === 0) jump(V.pos + 1);
    else if (e.button === 2) jump(V.pos - 1);
  });
  v.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); close(); } });
  v.addEventListener('contextmenu', (e) => e.preventDefault());
  $('hudKeep').onclick = () => { V.keep = !V.keep; hud(); };
  $('hudPlay').onclick = () => togglePlay();

  window.addEventListener('keydown', (e) => {
    if (!V.open) return;
    switch (e.key) {
      case ' ': if (V.timed) togglePlay(); else jump(V.pos + 1); break;
      case 'p': case 'P': togglePlay(); break;
      case 'ArrowRight': case 'PageDown': jump(V.pos + 1); break;
      case 'ArrowLeft': case 'Backspace': case 'PageUp': jump(V.pos - 1); break;
      case 'Escape': close(); break;
      case 'f': case 'F': case 'F11': zv.fullscreen(); break;
      case 'z': case 'Z': V.keep = !V.keep; hud(); break;
      case '0': V.z = 1; break;
      case '1': actualPixels(); break;
      case '+': case '=': zoomBy(1.25); break;
      case '-': zoomBy(0.8); break;
      default: return;
    }
    e.preventDefault();
  });

  return { open, close };
})();

// ---------------- start ----------------
(async function init() {
  S.info = await zv.info();
  $('version').textContent = 'Zview ' + S.info.version + ' · © Cynmark Systems Limited';
  $('cacheDir').textContent = S.info.cacheDir;
  if (!S.info.usingDefault && !S.info.settings.cacheDir) $('cacheWarn').textContent = `(${S.info.defaultCache} not found, using this folder instead)`;
  if (S.info.settings.thumbSize) {
    $('thumbSize').value = S.info.settings.thumbSize;
    document.documentElement.style.setProperty('--ts', S.info.settings.thumbSize + 'px');
  }
  S.mode = S.info.settings.viewMode === 'list' ? 'list' : 'grid';
  $('openCache').onclick = () => zv.openCache();
  $('chooseCache').onclick = async () => {
    const d = await zv.chooseCache();
    if (!d) return;
    S.info = await zv.info();
    $('cacheDir').textContent = S.info.cacheDir;
    $('cacheWarn').textContent = '';
    renderCollections();
  };
  goHome();
})();
