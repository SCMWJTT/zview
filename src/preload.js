const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('zv', {
  info: call('info'),
  setSettings: call('settings:set'),
  chooseCache: call('cache:choose'),
  openCache: call('cache:open'),
  pickFolder: call('folder:pick'),
  scan: call('folder:scan'),
  cachePaths: call('cache:paths'),
  cacheWrite: call('cache:write'),
  pickAudio: call('audio:pick'),
  pickVideos: call('video:pick'),
  saveText: call('text:save'),
  exists: call('file:exists'),
  reveal: call('file:reveal'),
  listCollections: call('col:list'),
  getCollection: call('col:get'),
  saveCollection: call('col:save'),
  deleteCollection: call('col:delete'),
  fullscreen: call('win:fullscreen'),
  onFullscreen: (fn) => ipcRenderer.on('fullscreen', (_e, v) => fn(v))
});
