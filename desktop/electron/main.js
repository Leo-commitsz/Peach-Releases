const { app, BrowserWindow, clipboard, globalShortcut, ipcMain, session, shell } = require('electron');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const fs = require('node:fs');
const innertube = require('./innertube');

let mainWindow = null;
let loginWindow = null;
let isMiniMode = false;
let lastNormalBounds = { width: 1280, height: 820 };
let ytPlayerWindow = null;
let ytPlayerPollTimer = null;
let ytCanvasTimer = null;
let ytCanvasEnabled = false;
let ytPlayerVolume = 0.85;
let ytPlayerMuted = false;
let ytPlayerCurrentVideoId = null;
let ytPlayerLastEndedFor = null;
let ytPlayerLastState = -1;
let ytVideoVisible = false;
let proxyServer = null;
let proxyPort = 0;

const YT_SESSION_PARTITION = 'persist:ytmusic';
const YT_LOGIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F';

// In-memory stream URL cache so repeated range requests stay fast
const streamCache = new Map();
const STREAM_TTL_MS = 2 * 60 * 60 * 1000;

const DEFAULT_STORE = {
  likedTracks: [],
  playlists: [],
  history: [],
  settings: {
    theme: 'light',
    accentColor: '#EFB8C8',
    dynamicAccent: true,
    glassIntensity: 0.72,
    glassBlur: 28,
    glassVibrancy: 150,
    glassTintStrength: 0.22,
    volume: 0.85,
  },
};

function getStorePath() {
  return path.join(app.getPath('userData'), 'peach-store.json');
}

function readStore() {
  try {
    const file = getStorePath();
    if (!fs.existsSync(file)) return structuredClone(DEFAULT_STORE);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      ...structuredClone(DEFAULT_STORE),
      ...parsed,
      settings: {
        ...DEFAULT_STORE.settings,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

function writeStore(patch) {
  const current = readStore();
  const next = {
    ...current,
    ...patch,
    settings: {
      ...current.settings,
      ...(patch?.settings || {}),
    },
  };
  try {
    fs.mkdirSync(path.dirname(getStorePath()), { recursive: true });
    fs.writeFileSync(getStorePath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
  return next;
}

async function resolveStream(videoId, forceRefresh = false) {
  const cached = streamCache.get(videoId);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < STREAM_TTL_MS) {
    return cached;
  }
  const info = await innertube.getStreamInfo(videoId);
  const entry = { ...info, fetchedAt: Date.now() };
  streamCache.set(videoId, entry);
  return entry;
}

function pipeRemoteAudio(remoteUrl, req, res, redirectsLeft = 4) {
  const client = remoteUrl.startsWith('https:') ? https : http;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: '*/*',
    'Accept-Encoding': 'identity',
  };
  if (req.headers.range) headers.Range = req.headers.range;

  const upstream = client.get(remoteUrl, { headers }, (upRes) => {
    if (
      upRes.statusCode >= 300 &&
      upRes.statusCode < 400 &&
      upRes.headers.location &&
      redirectsLeft > 0
    ) {
      upRes.resume();
      pipeRemoteAudio(upRes.headers.location, req, res, redirectsLeft - 1);
      return;
    }

    const outHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Accept-Ranges': upRes.headers['accept-ranges'] || 'bytes',
      'Content-Type': upRes.headers['content-type'] || 'audio/mp4',
    };
    if (upRes.headers['content-length']) outHeaders['Content-Length'] = upRes.headers['content-length'];
    if (upRes.headers['content-range']) outHeaders['Content-Range'] = upRes.headers['content-range'];

    res.writeHead(upRes.statusCode || 200, outHeaders);
    upRes.pipe(res);
  });

  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });

  req.on('close', () => {
    upstream.destroy();
  });
}

function getYtPlayerHtml(port) {
  const origin = `http://127.0.0.1:${port}`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Peach Audio Engine</title>
</head>
<body style="margin:0;background:#000;">
  <div id="player"></div>
  <script>
    const ORIGIN = ${JSON.stringify(origin)};
    let player = null;
    let ready = false;
    let pending = null;
    let lastTimeSent = 0;
    let volumePct = 85;
    let isMuted = false;

    function emit(payload) {
      fetch(ORIGIN + '/yt-player-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => {});
    }

    function applyVolume() {
      if (!player || !ready) return;
      try {
        player.setVolume(volumePct);
        if (isMuted) player.mute();
        else player.unMute();
      } catch {}
    }

    window.onYouTubeIframeAPIReady = function () {
      player = new YT.Player('player', {
        width: '320',
        height: '180',
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: ORIGIN,
        },
        events: {
          onReady: function () {
            ready = true;
            applyVolume();
            emit({ type: 'ready' });
            if (pending) {
              const p = pending;
              pending = null;
              window.__peachLoad(p.videoId, p.volume);
            }
          },
          onStateChange: function (e) {
            const state = e.data; // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
            let duration = 0;
            let currentTime = 0;
            try {
              duration = Number(player.getDuration() || 0);
              currentTime = Number(player.getCurrentTime() || 0);
            } catch {}
            emit({ type: 'state', state, currentTime, duration });
          },
          onError: function (e) {
            emit({ type: 'error', code: e.data });
          },
        },
      });
    };

    setInterval(function () {
      if (!player || !ready) return;
      try {
        const st = player.getPlayerState();
        if (st === 1 || st === 3) {
          const currentTime = Number(player.getCurrentTime() || 0);
          const duration = Number(player.getDuration() || 0);
          if (Math.abs(currentTime - lastTimeSent) >= 0.2 || st === 1) {
            lastTimeSent = currentTime;
            emit({ type: 'time', currentTime, duration });
          }
        }
      } catch {}
    }, 350);

    window.__peachLoad = function (videoId, vol01) {
      if (typeof vol01 === 'number' && !Number.isNaN(vol01)) {
        volumePct = Math.round(Math.max(0, Math.min(1, vol01)) * 100);
      }
      if (!player || !ready) {
        pending = { videoId, volume: vol01 };
        return true;
      }
      lastTimeSent = 0;
      applyVolume();
      player.loadVideoById({ videoId, startSeconds: 0 });
      player.playVideo();
      return true;
    };

    window.__peachPlay = function () {
      if (player && ready) {
        applyVolume();
        player.playVideo();
      }
    };
    window.__peachPause = function () {
      if (player && ready) player.pauseVideo();
    };
    window.__peachSeek = function (sec) {
      if (player && ready && Number.isFinite(sec)) {
        player.seekTo(Math.max(0, sec), true);
      }
    };
    window.__peachVolume = function (vol01) {
      volumePct = Math.round(Math.max(0, Math.min(1, Number(vol01) || 0)) * 100);
      applyVolume();
    };
    window.__peachMute = function (muted) {
      isMuted = Boolean(muted);
      applyVolume();
    };
  </script>
  <script src="https://www.youtube.com/iframe_api"></script>
</body>
</html>`;
}

function sendPlayerEvent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('player:event', payload);
}

function stopYtPlayerPolling() {
  if (ytPlayerPollTimer) {
    clearInterval(ytPlayerPollTimer);
    ytPlayerPollTimer = null;
  }
}

function startYtPlayerPolling() {
  if (ytPlayerPollTimer) return;
  ytPlayerPollTimer = setInterval(async () => {
    if (!ytPlayerWindow || ytPlayerWindow.isDestroyed()) {
      stopYtPlayerPolling();
      return;
    }
    try {
      const snap = await ytPlayerWindow.webContents.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (!v) return null;
        const targetVol = ${JSON.stringify(Math.max(0, Math.min(1, ytPlayerVolume)))};
        const targetMuted = ${JSON.stringify(Boolean(ytPlayerMuted))};
        if (Math.abs(v.volume - targetVol) > 0.01) v.volume = targetVol;
        if (v.muted !== targetMuted) v.muted = targetMuted;
        const dur = Number.isFinite(v.duration) ? v.duration : 0;
        const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
        const ended = Boolean(v.ended) || (dur > 5 && cur >= dur - 0.5 && v.paused);
        return {
          paused: v.paused,
          ended,
          currentTime: cur,
          duration: dur,
          readyState: v.readyState,
        };
      })()`, true);
      if (!snap) return;

      if (snap.ended) {
        if (ytPlayerLastEndedFor !== ytPlayerCurrentVideoId) {
          ytPlayerLastEndedFor = ytPlayerCurrentVideoId;
          ytPlayerLastState = 0;
          sendPlayerEvent({ type: 'state', state: 0, currentTime: snap.currentTime, duration: snap.duration });
        }
        return;
      }

      const nextState = snap.paused ? 2 : 1;
      if (nextState !== ytPlayerLastState) {
        ytPlayerLastState = nextState;
        sendPlayerEvent({ type: 'state', state: nextState, currentTime: snap.currentTime, duration: snap.duration });
      }
      sendPlayerEvent({ type: 'time', currentTime: snap.currentTime, duration: snap.duration });
    } catch {
      // page navigating; wait for next tick
    }
  }, 350);
}

const VIDEO_ONLY_CSS = `
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
    background: #000 !important;
  }
  ytd-masthead, #masthead-container, #secondary, #below, #comments,
  ytd-watch-metadata, #chat, .ytp-chrome-top, .ytp-chrome-bottom,
  .ytp-gradient-top, .ytp-gradient-bottom, .ytp-watermark,
  .ytp-ce-element, .ytp-pause-overlay, tp-yt-paper-dialog,
  ytd-consent-bump-v2-lightbox, ytd-popup-container, .ytp-overlays-container {
    display: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  video {
    position: fixed !important;
    inset: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: 100vw !important;
    max-height: 100vh !important;
    object-fit: cover !important;
    z-index: 2147483647 !important;
    background: #000 !important;
    border-radius: 18px !important;
  }
`;

function ensureYtPlayerWindow() {
  if (ytPlayerWindow && !ytPlayerWindow.isDestroyed()) return ytPlayerWindow;
  ytPlayerWindow = new BrowserWindow({
    width: 360,
    height: 360,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    roundedCorners: true,
    transparent: false,
    backgroundColor: '#000000',
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    webPreferences: {
      session: session.fromPartition(YT_SESSION_PARTITION),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  ytPlayerWindow.webContents.setAudioMuted(false);
  ytPlayerWindow.setIgnoreMouseEvents(true);
  ytPlayerWindow.webContents.on('did-finish-load', () => {
    ytPlayerWindow.webContents.insertCSS(VIDEO_ONLY_CSS).catch(() => {});
    execInYtPlayer(`(() => {
      const v = document.querySelector('video');
      if (v) {
        v.volume = ${JSON.stringify(Math.max(0, Math.min(1, ytPlayerVolume)))};
        v.muted = ${JSON.stringify(Boolean(ytPlayerMuted))};
        v.play().catch(() => {});
      }
    })()`);
  });
  ytPlayerWindow.on('closed', () => {
    stopYtPlayerPolling();
    ytPlayerWindow = null;
    ytVideoVisible = false;
  });
  startYtPlayerPolling();
  return ytPlayerWindow;
}

function stopYtCanvasStream() {
  if (ytCanvasTimer) {
    clearInterval(ytCanvasTimer);
    ytCanvasTimer = null;
  }
}

function startYtCanvasStream() {
  if (ytCanvasTimer) return;
  ytCanvasTimer = setInterval(async () => {
    if (!ytCanvasEnabled || !ytPlayerWindow || ytPlayerWindow.isDestroyed()) return;
    try {
      const result = await ytPlayerWindow.webContents.executeJavaScript(`(() => {
        const moviePlayer = document.querySelector('#movie_player');
        const isAd = Boolean(
          (moviePlayer && (moviePlayer.classList.contains('ad-showing') || moviePlayer.classList.contains('ad-interrupting'))) ||
          document.querySelector('.ytp-ad-player-overlay, .ytp-ad-module .ytp-ad-text')
        );
        if (isAd) return { ad: true, frame: null };
        const v = document.querySelector('video');
        if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return { ad: false, frame: null };
        if (!window.__peachCanvas) {
          window.__peachCanvas = document.createElement('canvas');
          window.__peachCanvas.width = 480;
          window.__peachCanvas.height = 270;
          window.__peachCtx = window.__peachCanvas.getContext('2d', { alpha: false });
        }
        window.__peachCtx.drawImage(v, 0, 0, 480, 270);
        return { ad: false, frame: window.__peachCanvas.toDataURL('image/jpeg', 0.62) };
      })()`, true);
      if (mainWindow && !mainWindow.isDestroyed() && result) {
        if (result.ad) {
          mainWindow.webContents.send('player:canvasFrame', null);
        } else if (result.frame) {
          mainWindow.webContents.send('player:canvasFrame', result.frame);
        }
      }
    } catch {
      // page navigating or unavailable; skip frame
    }
  }, 85); // ~12 fps — silky smooth for blurred Canvas background with low CPU
}

function hideYtVideoOverlay() {
  ytVideoVisible = false;
  ytCanvasEnabled = false;
  stopYtCanvasStream();
  if (ytPlayerWindow && !ytPlayerWindow.isDestroyed() && ytPlayerWindow.isVisible()) {
    ytPlayerWindow.hide();
  }
}

async function execInYtPlayer(js) {
  if (!ytPlayerWindow || ytPlayerWindow.isDestroyed()) return;
  try {
    await ytPlayerWindow.webContents.executeJavaScript(js, true);
  } catch (err) {
    console.error('ytPlayer command error:', err?.message || err);
  }
}

function startAudioProxy() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', `http://127.0.0.1:${proxyPort}`);
        if (url.pathname === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (url.pathname === '/yt-player') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(getYtPlayerHtml(proxyPort));
          return;
        }
        if (url.pathname === '/yt-player-event' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const payload = JSON.parse(body || '{}');
              if (payload.type === 'ready') {
                ytPlayerReady = true;
                if (pendingPlayerLoad) {
                  const p = pendingPlayerLoad;
                  pendingPlayerLoad = null;
                  execInYtPlayer(`window.__peachLoad(${JSON.stringify(p.videoId)}, ${Number(p.volume ?? 0.85)})`);
                }
              }
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('player:event', payload);
              }
            } catch {
              // ignore malformed event
            }
            res.writeHead(204);
            res.end();
          });
          return;
        }
        if (url.pathname !== '/stream') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const videoId = url.searchParams.get('v');
        if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
          res.writeHead(400);
          res.end('Invalid videoId');
          return;
        }
        const info = await resolveStream(videoId);
        pipeRemoteAudio(info.url, req, res);
      } catch (err) {
        console.error('Audio proxy error:', err?.message || err);
        if (!res.headersSent) res.writeHead(502);
        res.end('Stream unavailable');
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      proxyPort = addr.port;
      proxyServer = server;
      resolve(proxyPort);
    });
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'assets', 'logo.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    show: false,
    backgroundColor: '#FFFFFF',
    title: 'Peach',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  const sendState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('window:state', {
      maximized: mainWindow.isMaximized(),
    });
  };
  mainWindow.on('maximize', sendState);
  mainWindow.on('unmaximize', sendState);
  mainWindow.on('minimize', hideYtVideoOverlay);
  mainWindow.on('hide', hideYtVideoOverlay);
  mainWindow.on('blur', () => {
    if (ytPlayerWindow && !ytPlayerWindow.isDestroyed() && ytVideoVisible) {
      // Keep child locked to parent when still visible
    }
  });

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function sanitizeStoreForRenderer(store) {
  const { auth, ...rest } = store || {};
  return rest;
}

function getAuthPayload(store) {
  return {
    loggedIn: Boolean(store?.auth?.oauth || store?.auth?.cookie),
    method: store?.auth?.oauth ? 'oauth' : (store?.auth?.cookie ? 'cookie' : null),
    updatedAt: store?.auth?.updatedAt || null,
  };
}

function notifyAuthChanged(store) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('auth:changed', getAuthPayload(store));
}

async function collectYouTubeCookieHeader(ses) {
  const map = new Map();
  const urls = ['https://music.youtube.com', 'https://www.youtube.com', 'https://youtube.com'];
  for (const url of urls) {
    const cookies = await ses.cookies.get({ url });
    for (const c of cookies) {
      if (c?.name && c?.value) map.set(c.name, c.value);
    }
  }
  const hasAuth = map.has('SAPISID') || map.has('__Secure-3PAPISID') || map.has('__Secure-1PAPISID');
  if (!hasAuth) return null;
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

function openYouTubeLoginWindow() {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return Promise.resolve(getAuthPayload(readStore()));
  }

  return new Promise((resolve) => {
    const ytSession = session.fromPartition(YT_SESSION_PARTITION);
    const iconPath = path.join(__dirname, '..', 'assets', 'logo.png');
    let finished = false;

    const finalize = (result) => {
      if (finished) return;
      finished = true;
      resolve(result);
    };

    loginWindow = new BrowserWindow({
      width: 520,
      height: 700,
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      modal: false,
      backgroundColor: '#121214',
      title: 'Iniciar sesión en YouTube Music',
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      autoHideMenuBar: true,
      webPreferences: {
        session: ytSession,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const checkCookiesAndFinish = async (targetUrl) => {
      if (finished || !loginWindow || loginWindow.isDestroyed()) return;
      try {
        const isYouTube = /^https:\/\/(music|www)\.youtube\.com\//i.test(targetUrl || '');
        if (!isYouTube) return;
        const cookieHeader = await collectYouTubeCookieHeader(ytSession);
        if (!cookieHeader) return;

        const nextStore = writeStore({
          auth: { cookie: cookieHeader, updatedAt: Date.now() },
        });
        streamCache.clear();
        innertube.setCookie(cookieHeader);
        notifyAuthChanged(nextStore);

        const win = loginWindow;
        loginWindow = null;
        if (win && !win.isDestroyed()) win.close();
        finalize(getAuthPayload(nextStore));
      } catch (err) {
        console.error('Failed to capture YouTube cookies:', err);
      }
    };

    loginWindow.webContents.on('did-navigate', (_e, url) => checkCookiesAndFinish(url));
    loginWindow.webContents.on('did-finish-load', () => {
      if (loginWindow && !loginWindow.isDestroyed()) {
        checkCookiesAndFinish(loginWindow.webContents.getURL());
      }
    });

    loginWindow.on('closed', () => {
      loginWindow = null;
      finalize(getAuthPayload(readStore()));
    });

    loginWindow.loadURL(YT_LOGIN_URL);
  });
}

function registerIpc() {
  ipcMain.handle('yt:home', () => innertube.getHome());
  ipcMain.handle('yt:explore', () => innertube.getExplore());
  ipcMain.handle('yt:search', (_e, query, filter) => innertube.search(query, filter));
  ipcMain.handle('yt:album', (_e, browseId) => innertube.getAlbum(browseId));
  ipcMain.handle('yt:playlist', (_e, playlistId) => innertube.getPlaylist(playlistId));
  ipcMain.handle('yt:related', (_e, videoId) => innertube.getRelated(videoId));
  ipcMain.handle('yt:streamUrl', async (_e, videoId) => {
    const info = await resolveStream(videoId);
    return {
      streamUrl: `http://127.0.0.1:${proxyPort}/stream?v=${encodeURIComponent(videoId)}`,
      durationSec: info.durationSec,
      mimeType: info.mimeType,
    };
  });
  ipcMain.handle('lyrics:get', (_e, track) => innertube.getLyrics(track));
  ipcMain.handle('store:get', () => sanitizeStoreForRenderer(readStore()));
  ipcMain.handle('store:save', (_e, patch) => {
    const safePatch = { ...(patch || {}) };
    delete safePatch.auth;
    return sanitizeStoreForRenderer(writeStore(safePatch));
  });
  ipcMain.handle('auth:status', () => getAuthPayload(readStore()));
  ipcMain.handle('auth:login', async () => {
    const result = await innertube.startOAuthSignIn({
      onPending: ({ verificationUrl, userCode, expiresIn }) => {
        if (userCode) {
          clipboard.writeText(userCode);
        }
        const browserUrl =
          verificationUrl && /^https:\/\/(www\.)?google\.com\/device\b/i.test(verificationUrl)
            ? `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(verificationUrl)}`
            : verificationUrl;
        if (browserUrl && /^https?:\/\//.test(browserUrl)) {
          shell.openExternal(browserUrl).catch(() => {});
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('auth:pending', {
            verificationUrl: browserUrl,
            userCode,
            expiresIn,
            copied: Boolean(userCode),
          });
        }
      },
    });
    const nextStore = writeStore({
      auth: { oauth: result.credentials, updatedAt: Date.now() },
    });
    streamCache.clear();
    notifyAuthChanged(nextStore);
    return getAuthPayload(nextStore);
  });
  ipcMain.handle('auth:logout', async () => {
    await innertube.signOut();
    try {
      const ytSession = session.fromPartition(YT_SESSION_PARTITION);
      await ytSession.clearStorageData({ storages: ['cookies'] });
    } catch (err) {
      console.error('Failed to clear YT session cookies:', err);
    }
    const nextStore = writeStore({ auth: null });
    streamCache.clear();
    notifyAuthChanged(nextStore);
    return getAuthPayload(nextStore);
  });
  ipcMain.handle('clipboard:write', (_e, text) => {
    if (typeof text === 'string') clipboard.writeText(text);
    return true;
  });
  ipcMain.handle('player:load', async (_e, videoId, volume) => {
    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      throw new Error('ID de video inválido');
    }
    if (typeof volume === 'number' && !Number.isNaN(volume)) {
      ytPlayerVolume = Math.max(0, Math.min(1, volume));
    }
    ytPlayerCurrentVideoId = videoId;
    ytPlayerLastEndedFor = null;
    ytPlayerLastState = -1;
    const win = ensureYtPlayerWindow();
    // Pause previous audio immediately before navigating
    if (win.webContents.getURL().startsWith('http')) {
      await execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v) v.pause(); })()`);
    }
    startYtPlayerPolling();
    await win.loadURL(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
    return { ok: true };
  });
  ipcMain.handle('player:play', () => execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v) { v.volume = ${JSON.stringify(ytPlayerVolume)}; v.muted = ${JSON.stringify(ytPlayerMuted)}; v.play().catch(() => {}); } })()`));
  ipcMain.handle('player:pause', () => execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v) v.pause(); })()`));
  ipcMain.handle('player:seek', (_e, sec) => execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v && Number.isFinite(${Number(sec) || 0})) v.currentTime = Math.max(0, ${Number(sec) || 0}); })()`));
  ipcMain.handle('player:volume', (_e, vol) => {
    ytPlayerVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    return execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v) v.volume = ${JSON.stringify(ytPlayerVolume)}; })()`);
  });
  ipcMain.handle('player:mute', (_e, muted) => {
    ytPlayerMuted = Boolean(muted);
    return execInYtPlayer(`(() => { const v = document.querySelector('video'); if (v) v.muted = ${JSON.stringify(ytPlayerMuted)}; })()`);
  });
  ipcMain.handle('player:setBounds', (_e, rect) => {
    // Keep video window permanently hidden; stream live frames behind lyrics as Canvas instead!
    const enable = Boolean(rect && rect.visible && ytPlayerCurrentVideoId && !isMiniMode);
    if (ytPlayerWindow && !ytPlayerWindow.isDestroyed() && ytPlayerWindow.isVisible()) {
      ytPlayerWindow.hide();
    }
    ytVideoVisible = false;
    ytCanvasEnabled = enable;
    if (enable) {
      ensureYtPlayerWindow();
      startYtCanvasStream();
    } else {
      stopYtCanvasStream();
    }
    return { visible: enable };
  });
  ipcMain.handle('window:control', (_e, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') {
      if (isMiniMode) return;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') mainWindow.close();
  });
  ipcMain.handle('window:setMini', (_e, enabled) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { mini: false };
    const next = Boolean(enabled);
    if (next === isMiniMode) return { mini: isMiniMode };
    isMiniMode = next;
    if (isMiniMode) {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      lastNormalBounds = mainWindow.getBounds();
      mainWindow.setMinimumSize(360, 128);
      mainWindow.setSize(420, 148, true);
      mainWindow.setAlwaysOnTop(true, 'floating');
    } else {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setMinimumSize(920, 620);
      mainWindow.setBounds(lastNormalBounds, true);
    }
    mainWindow.webContents.send('window:mini', { mini: isMiniMode });
    return { mini: isMiniMode };
  });
  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) {
      return shell.openExternal(url);
    }
    return null;
  });
}

function registerGlobalMediaShortcuts() {
  const bindings = [
    ['MediaPlayPause', 'playPause'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'prev'],
  ];
  for (const [accel, action] of bindings) {
    try {
      globalShortcut.register(accel, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('media:action', { action });
        }
      });
    } catch {
      // Ignore if OS rejects shortcut
    }
  }
}

app.whenReady().then(async () => {
  const initialStore = readStore();
  if (initialStore?.auth?.oauth) {
    innertube.setOAuthCredentials(initialStore.auth.oauth);
  } else if (initialStore?.auth?.cookie) {
    innertube.setCookie(initialStore.auth.cookie);
  }
  await startAudioProxy();
  registerIpc();
  createWindow();
  registerGlobalMediaShortcuts();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  stopYtCanvasStream();
  stopYtPlayerPolling();
  if (ytPlayerWindow && !ytPlayerWindow.isDestroyed()) {
    ytPlayerWindow.destroy();
    ytPlayerWindow = null;
  }
  if (proxyServer) {
    proxyServer.close();
    proxyServer = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
