// Zview main process: window, file access, cache and collection storage.
const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const DEFAULT_CACHE = 'G:\\Cache\\Zview';
const EXTENSIONS = new Set(['.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.webp', '.bmp', '.avif', '.gif']);
const RENDERER_DIR = path.join(__dirname, 'renderer');

protocol.registerSchemesAsPrivileged([
  { scheme: 'zv', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let win = null;

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(s) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
function driveExists(p) {
  const root = path.parse(p).root;
  try { return fs.existsSync(root); } catch { return false; }
}
function cacheDir() {
  const s = readSettings();
  if (s.cacheDir && driveExists(s.cacheDir)) return s.cacheDir;
  if (driveExists(DEFAULT_CACHE)) return DEFAULT_CACHE;
  return path.join(app.getPath('userData'), 'cache');
}
const collectionsDir = () => path.join(cacheDir(), 'collections');
const imgDir = () => path.join(cacheDir(), 'img');
function cachePaths(key) {
  const d = path.join(imgDir(), key.slice(0, 2));
  return { dir: d, thumb: path.join(d, key + '_t.jpg'), preview: path.join(d, key + '_p.jpg') };
}

// ---------- folder scan ----------
// Returns the images found plus a count of everything skipped, so nothing is ignored silently.
async function scanFolder(folder, recursive) {
  const files = [];
  const skipped = {};      // extension -> count
  const errors = [];       // files or folders that could not be read
  let folders = 0;
  async function walk(dir) {
    let entries;
    try { entries = await fsp.readdir(dir); } catch (err) { errors.push(dir + ' (' + err.code + ')'); return; }
    for (const name of entries) {
      const full = path.join(dir, name);
      let st;
      try { st = await fsp.stat(full); } catch (err) { errors.push(name + ' (' + err.code + ')'); continue; }
      if (st.isDirectory()) { folders++; if (recursive) await walk(full); continue; }
      const ext = path.extname(name).toLowerCase();
      if (!EXTENSIONS.has(ext)) { const k = ext || '(no extension)'; skipped[k] = (skipped[k] || 0) + 1; continue; }
      const key = crypto.createHash('sha1').update(`${full.toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
      files.push({ path: full, name, size: st.size, key });
    }
  }
  await walk(folder);
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  return { files, skipped, errors, folders };
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('info', () => ({
    cacheDir: cacheDir(),
    defaultCache: DEFAULT_CACHE,
    usingDefault: cacheDir() === DEFAULT_CACHE,
    version: app.getVersion(),
    settings: readSettings()
  }));
  ipcMain.handle('settings:set', (_e, patch) => { const s = { ...readSettings(), ...patch }; writeSettings(s); return s; });
  ipcMain.handle('cache:choose', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose cache folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    writeSettings({ ...readSettings(), cacheDir: r.filePaths[0] });
    return r.filePaths[0];
  });
  ipcMain.handle('cache:open', () => { fs.mkdirSync(cacheDir(), { recursive: true }); shell.openPath(cacheDir()); });

  ipcMain.handle('folder:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a folder of images', properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('folder:scan', (_e, folder, recursive) => scanFolder(folder, !!recursive));

  ipcMain.handle('cache:paths', (_e, keys) => keys.map((k) => {
    const p = cachePaths(k);
    return { key: k, thumb: p.thumb, preview: p.preview, ready: fs.existsSync(p.thumb) && fs.existsSync(p.preview) };
  }));
  ipcMain.handle('cache:write', async (_e, key, thumb, preview) => {
    const p = cachePaths(key);
    await fsp.mkdir(p.dir, { recursive: true });
    await fsp.writeFile(p.preview, Buffer.from(preview));
    await fsp.writeFile(p.thumb, Buffer.from(thumb));
    return true;
  });
  ipcMain.handle('audio:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose the narration sound file',
      properties: ['openFile'],
      filters: [{ name: 'Sound files', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm'] }, { name: 'All files', extensions: ['*'] }]
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('video:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose video clips',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Video clips', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'] }, { name: 'All files', extensions: ['*'] }]
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('text:save', async (_e, defaultName, content) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save cue list',
      defaultPath: path.join(app.getPath('documents'), defaultName),
      filters: [{ name: 'Text', extensions: ['txt'] }]
    });
    if (r.canceled || !r.filePath) return null;
    await fsp.writeFile(r.filePath, '﻿' + content.replace(/\n/g, '\r\n'), 'utf8');
    return r.filePath;
  });
  ipcMain.handle('file:exists', (_e, p) => fs.existsSync(p));
  ipcMain.handle('file:reveal', (_e, p) => shell.showItemInFolder(p));

  ipcMain.handle('col:list', async () => {
    const dir = collectionsDir();
    let files = [];
    try { files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json')); } catch { return []; }
    const list = [];
    for (const f of files) {
      try {
        const c = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
        list.push({ id: c.id, name: c.name, created: c.created, updated: c.updated, count: c.items.length, source: c.source, cover: c.items[0] ? cachePaths(c.items[0].key).thumb : null });
      } catch { /* damaged file: skipped */ }
    }
    list.sort((a, b) => (b.updated || b.created || '').localeCompare(a.updated || a.created || ''));
    return list;
  });
  ipcMain.handle('col:get', async (_e, id) => JSON.parse(await fsp.readFile(path.join(collectionsDir(), id + '.json'), 'utf8')));
  ipcMain.handle('col:save', async (_e, col) => {
    await fsp.mkdir(collectionsDir(), { recursive: true });
    col.updated = new Date().toISOString();
    if (!col.created) col.created = col.updated;
    await fsp.writeFile(path.join(collectionsDir(), col.id + '.json'), JSON.stringify(col, null, 1));
    return col;
  });
  ipcMain.handle('col:delete', async (_e, id) => { await fsp.rm(path.join(collectionsDir(), id + '.json'), { force: true }); return true; });

  ipcMain.handle('win:fullscreen', (_e, on) => { if (win) win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on); return win ? win.isFullScreen() : false; });
}

// ---------- protocol: zv://app/... serves the interface, zv://f/<path> serves a file from disk ----------
function registerProtocol() {
  protocol.handle('zv', (req) => {
    const u = new URL(req.url);
    if (u.host === 'app') {
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
      const full = path.normalize(path.join(RENDERER_DIR, rel));
      if (!full.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(full).toString());
    }
    if (u.host === 'f') {
      const p = decodeURIComponent(u.pathname.slice(1));
      return net.fetch(pathToFileURL(p).toString());
    }
    return new Response('Not found', { status: 404 });
  });
}

// Window opens as a normal window. Its last size and position are remembered.
function savedBounds() {
  const b = readSettings().window;
  if (!b || !b.width || !b.height) return null;
  const area = screen.getDisplayMatching(b).workArea;
  const visible = b.x < area.x + area.width - 100 && b.x + b.width > area.x + 100 && b.y >= area.y - 10 && b.y < area.y + area.height - 100;
  if (!visible) return null;
  return { x: b.x, y: b.y, width: Math.min(b.width, area.width), height: Math.min(b.height, area.height), maximized: !!b.maximized };
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const saved = savedBounds();
  const size = saved || { width: Math.min(1400, area.width - 80), height: Math.min(900, area.height - 80) };
  win = new BrowserWindow({
    ...size, minWidth: 900, minHeight: 600,
    backgroundColor: '#0b0c0e',
    title: 'Zview',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0c0e', symbolColor: '#a8aab2', height: 38 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  win.setMenuBarVisibility(false);
  if (!saved) win.center();
  win.once('ready-to-show', () => { if (saved && saved.maximized) win.maximize(); win.show(); });
  win.on('close', () => {
    try { writeSettings({ ...readSettings(), window: { ...win.getNormalBounds(), maximized: win.isMaximized() } }); } catch { /* ignore */ }
  });
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  win.loadURL('zv://app/index.html');
}

app.whenReady().then(() => {
  registerProtocol();
  registerIpc();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
