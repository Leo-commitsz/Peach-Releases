const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('peachAPI', {
  platform: process.platform,
  getHome: () => ipcRenderer.invoke('yt:home'),
  getExplore: () => ipcRenderer.invoke('yt:explore'),
  search: (query, filter) => ipcRenderer.invoke('yt:search', query, filter),
  getAlbum: (browseId) => ipcRenderer.invoke('yt:album', browseId),
  getPlaylist: (playlistId) => ipcRenderer.invoke('yt:playlist', playlistId),
  getRelated: (videoId) => ipcRenderer.invoke('yt:related', videoId),
  getStreamUrl: (videoId) => ipcRenderer.invoke('yt:streamUrl', videoId),
  playerLoad: (videoId, volume) => ipcRenderer.invoke('player:load', videoId, volume),
  playerPlay: () => ipcRenderer.invoke('player:play'),
  playerPause: () => ipcRenderer.invoke('player:pause'),
  playerSeek: (seconds) => ipcRenderer.invoke('player:seek', seconds),
  playerSetVolume: (volume) => ipcRenderer.invoke('player:volume', volume),
  playerSetMuted: (muted) => ipcRenderer.invoke('player:mute', muted),
  playerSetBounds: (rect) => ipcRenderer.invoke('player:setBounds', rect),
  onPlayerEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('player:event', listener);
    return () => ipcRenderer.removeListener('player:event', listener);
  },
  onCanvasFrame: (callback) => {
    const listener = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on('player:canvasFrame', listener);
    return () => ipcRenderer.removeListener('player:canvasFrame', listener);
  },
  getLyrics: (track) => ipcRenderer.invoke('lyrics:get', track),
  getStore: () => ipcRenderer.invoke('store:get'),
  saveStore: (patch) => ipcRenderer.invoke('store:save', patch),
  getAuthStatus: () => ipcRenderer.invoke('auth:status'),
  loginYouTube: () => ipcRenderer.invoke('auth:login'),
  logoutYouTube: () => ipcRenderer.invoke('auth:logout'),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  onAuthChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('auth:changed', listener);
    return () => ipcRenderer.removeListener('auth:changed', listener);
  },
  onAuthPending: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('auth:pending', listener);
    return () => ipcRenderer.removeListener('auth:pending', listener);
  },
  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  setMiniMode: (enabled) => ipcRenderer.invoke('window:setMini', enabled),
  onMiniMode: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('window:mini', listener);
    return () => ipcRenderer.removeListener('window:mini', listener);
  },
  onMediaAction: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('media:action', listener);
    return () => ipcRenderer.removeListener('media:action', listener);
  },
  onWindowState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
