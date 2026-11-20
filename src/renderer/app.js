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
  if (screen === 'grid' && S.col) {
    const back = document.createElement('button');
    back.textContent = '‹ Collections';
    back.onclick = () => goHome();
    const name = document.createElement('button');
    name.className = 'current';
    name.textContent = S.col.name;
    name.title = 'Rename';
    name.onclick = async () => {
      const v = await askText('Rename collection', S.col.name);
      if (v) { S.col.name = v; await zv.saveCollection(S.col); renderCrumb('grid'); }
    };
    c.append(back, name);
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

// ---------------- grid ----------------
async function openCollection(id) {
  S.col = await zv.getCollection(id);
  S.sel.clear(); S.anchor = null; S.lastViewed = null;
  show('grid');
  await loadPaths();
  renderGrid();
}

async function loadPaths() {
  const paths = await zv.cachePaths(S.col.items.map((i) => i.key));
  S.paths = new Map(paths.map((p) => [p.key, p]));
}

function renderGrid() {
  const box = $('thumbs');
  box.innerHTML = '';
  const frag = document.createDocumentFragment();
  S.col.items.forEach((it, i) => {
    const p = S.paths.get(it.key);
    const t = document.createElement('div');
    t.className = 'tile' + (p && p.ready ? '' : ' missing');
    t.dataset.i = i;
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async';
    if (p && p.ready) img.src = fileUrl(p.thumb);
    const cap = document.createElement('div');
    cap.className = 'cap'; cap.textContent = it.name;
    t.append(img, cap);
    frag.appendChild(t);
  });
  box.appendChild(frag);
  refreshSel();
}

function refreshSel() {
  for (const t of $('thumbs').children) {
    const i = +t.dataset.i;
    t.classList.toggle('sel', S.sel.has(i));
    t.classList.toggle('last', S.lastViewed === i);
  }
  const n = S.sel.size;
  $('gridInfo').textContent = `${S.col.items.length} images` + (n ? ` · ${n} selected` : '') + ' · Click to select, double-click to view';
  $('viewBtn').textContent = n ? `View selected (${n})` : 'View all';
  $('saveSubset').disabled = !n;
}

$('thumbs').addEventListener('click', (e) => {
  const t = e.target.closest('.tile');
  if (!t) return;
  const i = +t.dataset.i;
  if (e.shiftKey && S.anchor !== null) {
    const [a, b] = [Math.min(S.anchor, i), Math.max(S.anchor, i)];
    for (let k = a; k <= b; k++) S.sel.add(k);
  } else {
    if (S.sel.has(i)) S.sel.delete(i); else S.sel.add(i);
    S.anchor = i;
  }
  refreshSel();
});
$('thumbs').addEventListener('dblclick', (e) => {
  const t = e.target.closest('.tile');
  if (!t) return;
  const i = +t.dataset.i;
  if (S.sel.size > 1 && S.sel.has(i)) {
    const list = [...S.sel].sort((a, b) => a - b);
    Viewer.open(list, list.indexOf(i));
  } else {
    Viewer.open(S.col.items.map((_, k) => k), i);
  }
});
$('viewBtn').onclick = () => {
  const list = S.sel.size ? [...S.sel].sort((a, b) => a - b) : S.col.items.map((_, k) => k);
  Viewer.open(list, 0);
};
$('selAll').onclick = () => { S.col.items.forEach((_, i) => S.sel.add(i)); refreshSel(); };
$('selNone').onclick = () => { S.sel.clear(); refreshSel(); };
$('thumbSize').oninput = (e) => { document.documentElement.style.setProperty('--ts', e.target.value + 'px'); zv.setSettings({ thumbSize: +e.target.value }); };

$('saveSubset').onclick = async () => {
  const name = await askText(`Name for the new collection (${S.sel.size} images)`, S.col.name + ' – selection');
  if (!name) return;
  const items = [...S.sel].sort((a, b) => a - b).map((i) => ({ ...S.col.items[i] }));
  const col = { id: newId(), name, source: { ...S.col.source, subsetOf: S.col.id }, items };
  await zv.saveCollection(col);
  status(`Saved new collection "${name}" with ${items.length} images. It is on the Collections page.`);
};

$('updateCol').onclick = async () => {
  if (S.busy) return;
  const col = S.col;
  let added = 0, removed = 0;
  if (col.source && col.source.folder && !col.source.subsetOf) {
    status('Checking folder for changes…');
    const found = (await zv.scan(col.source.folder, col.source.recursive)).files;
    const old = new Map(col.items.map((i) => [i.key, i]));
    const keys = new Set(found.map((f) => f.key));
    removed = col.items.filter((i) => !keys.has(i.key)).length;
    col.items = found.map((f) => old.get(f.key) || (added++, { path: f.path, name: f.name, key: f.key }));
  }
  await buildCache(col);
  await zv.saveCollection(col);
  await loadPaths();
  S.sel.clear();
  renderGrid();
  if (added || removed) status($('status').textContent + ` Folder changes: ${added} added, ${removed} removed.`);
};

// ---------------- viewer ----------------
const Viewer = (() => {
  const v = $('viewer'), stage = $('stage');
  const V = { open: false, list: [], pos: 0, slots: new Map(), z: 1, mx: 0, my: 0, cur: null, snap: true, keep: false, raf: 0, wasFull: false, idleT: 0, hintT: 0, loadToken: 0 };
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

  async function open(list, start) {
    if (!list.length) return;
    V.list = list; V.open = true; V.cur = null; V.last = 0;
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
    refreshSel();
    const t = $('thumbs').querySelector(`.tile[data-i="${S.lastViewed}"]`);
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
  v.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.hudbtn')) return;
    if (e.button === 0) go(V.pos + 1);
    else if (e.button === 2) go(V.pos - 1);
    else if (e.button === 1) { e.preventDefault(); close(); }
  });
  v.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  v.addEventListener('contextmenu', (e) => e.preventDefault());
  $('hudKeep').onclick = () => { V.keep = !V.keep; hud(); };

  window.addEventListener('keydown', (e) => {
    if (!V.open) return;
    switch (e.key) {
      case 'ArrowRight': case ' ': case 'PageDown': go(V.pos + 1); break;
      case 'ArrowLeft': case 'Backspace': case 'PageUp': go(V.pos - 1); break;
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
