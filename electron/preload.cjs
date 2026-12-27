const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('chartshift', {
  openFile: call('file:open'),
  saveFile: call('file:save'),
  pickFiles: call('file:pickMany'),
  readPicked: call('file:readPicked'),
  // A file opened from Explorer: ask for one now, and be told when another comes.
  waitingFile: call('file:waiting'),
  onWaitingFile: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on('file:waiting', wrapped);
    return () => ipcRenderer.removeListener('file:waiting', wrapped);
  },
  print: call('print'),
  readClipboardText: call('clipboard:readText'),
  writeClipboardText: call('clipboard:writeText'),
  debug: { info: call('debug:info'), devtools: call('debug:devtools') },
  setDirty: (dirty) => ipcRenderer.send('dirty', dirty),
  present: (on) => ipcRenderer.send('present', on),
  setTitle: (title) => ipcRenderer.send('title', title),
  library: {
    info: call('library:info'),
    list: call('library:list'),
    read: call('library:read'),
    exists: call('library:exists'),
    write: call('library:write'),
    remove: call('library:remove'),
    rename: call('library:rename'),
    saveSetlist: call('library:saveSetlist'),
    createSetlist: call('library:createSetlist'),
    renameSetlist: call('library:renameSetlist'),
    setTags: call('library:setTags'),
    removeSetlist: call('library:removeSetlist'),
    reveal: call('library:reveal'),
    exportAll: call('library:export'),
    importAll: call('library:import'),
    setFolder: call('library:setFolder'),
    readHymnals: call('library:readHymnals'),
    saveHymnals: call('library:saveHymnals'),
  },
  settings: {
    get: call('settings:get'),
    set: call('settings:set'),
  },
  update: {
    check: call('update:check'),
    download: call('update:download'),
    install: call('update:install'),
    // Calls back with { received, total } while the installer downloads; returns a function that stops listening.
    onProgress: (listener) => {
      const wrapped = (_event, progress) => listener(progress);
      ipcRenderer.on('update:progress', wrapped);
      return () => ipcRenderer.removeListener('update:progress', wrapped);
    },
  },
  recovery: {
    save: call('recovery:save'),
    load: call('recovery:load'),
    clear: call('recovery:clear'),
  },
});
