let ytBrowsePromise = null;
let ytAuthPromise = null;
let authCookie = null;
let authCredentials = null;
let authUpdatedAt = null;
let oauthInProgress = false;

function setCookie(cookie) {
  const next = cookie && String(cookie).trim() ? String(cookie).trim() : null;
  if (next !== authCookie) {
    authCookie = next;
    if (next) authCredentials = null;
    authUpdatedAt = next ? Date.now() : null;
    ytAuthPromise = null;
  }
}

function setOAuthCredentials(credentials) {
  const next = credentials && typeof credentials === 'object' ? credentials : null;
  authCredentials = next;
  if (next) authCookie = null;
  authUpdatedAt = next ? Date.now() : null;
  ytAuthPromise = null;
}

function clearAuth() {
  authCookie = null;
  authCredentials = null;
  authUpdatedAt = null;
  ytAuthPromise = null;
}

function getAuthStatus() {
  return {
    loggedIn: Boolean(authCredentials || authCookie),
    method: authCredentials ? 'oauth' : (authCookie ? 'cookie' : null),
    updatedAt: authUpdatedAt,
  };
}

// Unauthenticated client for catalog browsing (avoids HTTP 400 from TV OAuth tokens on music endpoints)
async function getInnertube() {
  if (!ytBrowsePromise) {
    ytBrowsePromise = (async () => {
      const { Innertube, UniversalCache } = await import('youtubei.js');
      return Innertube.create({
        cache: new UniversalCache(false),
        generate_session_locally: true,
        lang: 'es',
        location: 'US',
      });
    })().catch((err) => {
      ytBrowsePromise = null;
      throw err;
    });
  }
  return ytBrowsePromise;
}

// Authenticated client for stream playback (uses OAuth2 TV token or cookie when available)
async function getAuthInnertube() {
  if (!authCookie && !authCredentials) return getInnertube();
  if (!ytAuthPromise) {
    const cookieSnapshot = authCookie;
    const credsSnapshot = authCredentials;
    ytAuthPromise = (async () => {
      const { Innertube, UniversalCache } = await import('youtubei.js');
      const opts = {
        cache: new UniversalCache(false),
        generate_session_locally: !cookieSnapshot && !credsSnapshot,
        lang: 'es',
        location: 'US',
      };
      if (cookieSnapshot) opts.cookie = cookieSnapshot;
      const yt = await Innertube.create(opts);
      if (credsSnapshot) {
        try {
          await yt.session.signIn(credsSnapshot);
          if (yt.session.oauth?.oauth2_tokens) {
            authCredentials = yt.session.oauth.oauth2_tokens;
          }
        } catch (err) {
          console.error('Failed to restore OAuth session:', err?.message || err);
        }
      }
      return yt;
    })().catch((err) => {
      ytAuthPromise = null;
      throw err;
    });
  }
  return ytAuthPromise;
}

async function startOAuthSignIn({ onPending } = {}) {
  if (oauthInProgress) {
    throw new Error('Ya hay un inicio de sesión en curso.');
  }
  oauthInProgress = true;
  try {
    const { Innertube, UniversalCache } = await import('youtubei.js');
    const yt = await Innertube.create({
      cache: new UniversalCache(false),
      generate_session_locally: true,
      lang: 'es',
      location: 'US',
    });

    const credentials = await new Promise((resolve, reject) => {
      yt.session.once('auth-pending', (data) => {
        if (typeof onPending === 'function') {
          onPending({
            verificationUrl: data?.verification_url || 'https://www.google.com/device',
            userCode: data?.user_code || '',
            expiresIn: Number(data?.expires_in || 1800),
          });
        }
      });
      yt.session.once('auth', ({ credentials: creds }) => {
        resolve(creds);
      });
      yt.session.once('auth-error', (err) => {
        reject(err);
      });
      yt.session.signIn().catch(reject);
    });

    authCredentials = credentials;
    authCookie = null;
    authUpdatedAt = Date.now();
    ytAuthPromise = Promise.resolve(yt);

    return {
      credentials,
      status: getAuthStatus(),
    };
  } finally {
    oauthInProgress = false;
  }
}

async function signOut() {
  if (authCredentials && ytAuthPromise) {
    try {
      const yt = await ytAuthPromise;
      await yt.session.signOut();
    } catch {
      // ignore revoke errors on sign out
    }
  }
  clearAuth();
  return getAuthStatus();
}

function getBestThumbnail(thumbnails) {
  if (!thumbnails) return '';
  const list = Array.isArray(thumbnails) ? thumbnails : thumbnails.contents || [];
  if (!list.length) return '';
  const sorted = [...list].sort((a, b) => (b.width || 0) - (a.width || 0));
  let url = sorted[0]?.url || '';
  if (url.startsWith('//')) url = 'https:' + url;
  // Request high-resolution HD album art from ALL Google/YouTube image CDNs (including yt3.googleusercontent.com)
  if (/(googleusercontent|ggpht)\.com/i.test(url)) {
    if (/=w\d+-h\d+/i.test(url)) {
      url = url.replace(/=w\d+-h\d+[^&]*/i, '=w1200-h1200-l95-rj');
    } else if (/=s\d+/i.test(url)) {
      url = url.replace(/=s\d+[^&]*/i, '=s1200-l95-rj');
    }
  } else if (url.includes('i.ytimg.com/vi/')) {
    url = url.replace(/\/(default|mqdefault|hqdefault)\.jpg(\?|$)/i, '/sddefault.jpg$2');
  }
  return url;
}

function textOf(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val.toString === 'function' && val.toString() !== '[object Object]') {
    return val.toString();
  }
  if (Array.isArray(val.runs)) return val.runs.map((r) => r.text || '').join('');
  return val.text || '';
}

function parseDuration(str) {
  if (typeof str === 'number') return str;
  if (!str || typeof str !== 'string') return 0;
  const parts = str.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function normalizeArtist(item) {
  if (Array.isArray(item.artists) && item.artists.length) {
    return item.artists.map((a) => textOf(a.name)).filter(Boolean).join(', ');
  }
  if (Array.isArray(item.authors) && item.authors.length) {
    return item.authors.map((a) => textOf(a.name)).filter(Boolean).join(', ');
  }
  if (item.author) {
    if (Array.isArray(item.author)) return item.author.map((a) => textOf(a.name)).filter(Boolean).join(', ');
    return textOf(item.author.name || item.author);
  }
  if (item.subtitle) return textOf(item.subtitle);
  if (Array.isArray(item.flex_columns) && item.flex_columns[1]) {
    const colText = textOf(item.flex_columns[1].title || item.flex_columns[1]);
    if (colText) return colText;
  }
  return '';
}

function normalizeMusicItem(item) {
  if (!item) return null;
  const videoId = item.id || item.video_id || item.endpoint?.payload?.videoId || null;
  const browseId = item.endpoint?.payload?.browseId || item.id || null;
  const typeRaw = String(item.item_type || item.type || '').toLowerCase();

  let kind = 'song';
  if (typeRaw.includes('album')) kind = 'album';
  else if (typeRaw.includes('playlist')) kind = 'playlist';
  else if (typeRaw.includes('artist')) kind = 'artist';
  else if (typeRaw.includes('video')) kind = 'video';

  const title = textOf(item.title || item.name);
  if (!title) return null;

  const thumbnail = getBestThumbnail(item.thumbnails || item.thumbnail?.contents || item.thumbnail);
  const artist = normalizeArtist(item);
  const album = item.album ? textOf(item.album.name || item.album) : '';
  const durationSec = typeof item.duration?.seconds === 'number'
    ? item.duration.seconds
    : parseDuration(textOf(item.duration?.text || item.duration));

  return {
    id: kind === 'album' || kind === 'playlist' || kind === 'artist' ? (browseId || videoId) : (videoId || browseId),
    videoId: (kind === 'song' || kind === 'video') ? videoId : null,
    browseId: (kind === 'album' || kind === 'playlist' || kind === 'artist') ? (browseId || item.id) : null,
    kind,
    title,
    artist: artist || 'Artista desconocido',
    album,
    thumbnail,
    durationSec,
    durationText: durationSec ? formatDuration(durationSec) : (textOf(item.duration?.text || item.duration) || ''),
    explicit: Boolean(item.badges?.some?.((b) => String(b?.label || '').toLowerCase().includes('explicit'))),
  };
}

function extractShelves(page) {
  const shelves = [];
  const rawSections = page?.sections || page?.contents || [];
  for (const section of rawSections) {
    const title = textOf(section.header?.title || section.title);
    const rawItems = section.contents || section.items || [];
    const items = [];
    for (const raw of rawItems) {
      const normalized = normalizeMusicItem(raw);
      if (normalized && (normalized.videoId || normalized.browseId)) {
        items.push(normalized);
      }
    }
    if (items.length) {
      shelves.push({
        title: title || 'Destacados',
        items: items.slice(0, 18),
      });
    }
  }
  return shelves;
}

async function getHome() {
  const yt = await getInnertube();
  const home = await yt.music.getHomeFeed();
  let shelves = extractShelves(home);
  if (!shelves.length) {
    const search = await yt.music.search('top music hits', { type: 'song' });
    const items = (search.songs?.contents || []).map(normalizeMusicItem).filter((i) => i && i.videoId);
    if (items.length) shelves = [{ title: 'Para ti', items }];
  }
  return { shelves };
}

async function getExplore() {
  const yt = await getInnertube();
  const shelves = [];
  try {
    const explore = await yt.music.getExplore();
    shelves.push(...extractShelves(explore));
  } catch {
    // fallback below
  }
  if (!shelves.length) {
    const queries = [
      { title: 'Éxitos globales', q: 'global top songs 2026' },
      { title: 'Pop y Indie', q: 'pop indie hits' },
      { title: 'Urbano y Latino', q: 'musica latina exitos' },
    ];
    for (const entry of queries) {
      try {
        const res = await yt.music.search(entry.q, { type: 'song' });
        const items = (res.songs?.contents || []).map(normalizeMusicItem).filter((i) => i && i.videoId);
        if (items.length) shelves.push({ title: entry.title, items: items.slice(0, 14) });
      } catch {
        // continue
      }
    }
  }
  return { shelves };
}

async function search(query, filter = 'all') {
  const trimmed = String(query || '').trim();
  if (!trimmed) return { songs: [], albums: [], artists: [], playlists: [] };

  const yt = await getInnertube();
  const typeMap = {
    songs: 'song',
    albums: 'album',
    artists: 'artist',
    playlists: 'playlist',
  };

  if (typeMap[filter]) {
    const res = await yt.music.search(trimmed, { type: typeMap[filter] });
    const key = filter;
    const list = (res[key]?.contents || res.contents?.[0]?.contents || [])
      .map(normalizeMusicItem)
      .filter(Boolean);
    return {
      songs: filter === 'songs' ? list : [],
      albums: filter === 'albums' ? list : [],
      artists: filter === 'artists' ? list : [],
      playlists: filter === 'playlists' ? list : [],
    };
  }

  const [songsRes, albumsRes, artistsRes, playlistsRes] = await Promise.allSettled([
    yt.music.search(trimmed, { type: 'song' }),
    yt.music.search(trimmed, { type: 'album' }),
    yt.music.search(trimmed, { type: 'artist' }),
    yt.music.search(trimmed, { type: 'playlist' }),
  ]);

  const pick = (settled, prop) => {
    if (settled.status !== 'fulfilled') return [];
    const val = settled.value;
    const raw = val?.[prop]?.contents || val?.contents?.[0]?.contents || [];
    return raw.map(normalizeMusicItem).filter(Boolean).slice(0, 20);
  };

  return {
    songs: pick(songsRes, 'songs'),
    albums: pick(albumsRes, 'albums'),
    artists: pick(artistsRes, 'artists'),
    playlists: pick(playlistsRes, 'playlists'),
  };
}

async function getAlbum(browseId) {
  const yt = await getInnertube();
  const album = await yt.music.getAlbum(browseId);
  const title = textOf(album.header?.title);
  const subtitle = textOf(album.header?.subtitle);
  const thumbnail = getBestThumbnail(album.header?.thumbnail?.contents || album.header?.thumbnails);
  const tracks = (album.contents || []).map((item) => {
    const norm = normalizeMusicItem(item);
    if (!norm) return null;
    if (!norm.thumbnail) norm.thumbnail = thumbnail;
    if (!norm.album) norm.album = title;
    if (!norm.artist || norm.artist === 'Artista desconocido') norm.artist = subtitle;
    return norm;
  }).filter((t) => t && t.videoId);
  return { id: browseId, title, subtitle, thumbnail, tracks };
}

async function getPlaylist(playlistId) {
  const yt = await getInnertube();
  const cleanId = String(playlistId || '').replace(/^VL/, '');
  let playlist;
  try {
    playlist = await yt.music.getPlaylist(cleanId);
  } catch {
    playlist = await yt.getPlaylist(cleanId);
  }
  const title = textOf(playlist.header?.title || playlist.info?.title);
  const subtitle = textOf(playlist.header?.subtitle || playlist.header?.description || playlist.info?.description);
  const thumbnail = getBestThumbnail(
    playlist.header?.thumbnail?.contents || playlist.header?.thumbnails || playlist.info?.thumbnails
  );
  const tracks = (playlist.items || playlist.contents || []).map((item) => {
    const norm = normalizeMusicItem(item);
    if (!norm) return null;
    if (!norm.thumbnail) norm.thumbnail = thumbnail;
    return norm;
  }).filter((t) => t && t.videoId);
  return { id: cleanId, title, subtitle, thumbnail, tracks };
}

async function getRelated(videoId) {
  const yt = await getInnertube();
  try {
    const upNext = await yt.music.getUpNext(videoId);
    const items = (upNext?.contents || [])
      .map(normalizeMusicItem)
      .filter((i) => i && i.videoId && i.videoId !== videoId);
    return { tracks: items.slice(0, 20) };
  } catch {
    return { tracks: [] };
  }
}

async function getStreamInfo(videoId) {
  const yt = await getAuthInnertube();
  const isLoggedIn = Boolean(authCredentials || authCookie);
  const clients = authCredentials
    ? ['TV', 'ANDROID_VR', 'VISIONOS', 'YTMUSIC', 'WEB', 'MWEB', 'IOS', 'ANDROID']
    : (isLoggedIn
      ? ['YTMUSIC', 'TV', 'WEB', 'MWEB', 'IOS', 'ANDROID']
      : ['ANDROID_VR', 'VISIONOS', 'YTMUSIC', 'IOS', 'TV', 'MWEB', 'WEB', 'ANDROID']);
  let lastError = null;
  let loginRequiredReason = null;

  for (const client of clients) {
    try {
      const info = await yt.getBasicInfo(videoId, client);
      const status = String(info.playability_status?.status || '');
      const reason = String(info.playability_status?.reason || '');
      if (
        status === 'LOGIN_REQUIRED' ||
        /inicia sesi[oó]n|sign in|confirm you.+not a bot|no eres un bot/i.test(reason)
      ) {
        loginRequiredReason = reason || 'Inicia sesión en YouTube Music para confirmar que no eres un bot.';
      }

      const sd = info.streaming_data;
      if (!sd) continue;

      const formats = [
        ...(sd.adaptive_formats || []),
        ...(sd.formats || []),
      ].filter((f) => f && (f.has_audio || String(f.mime_type || '').startsWith('audio/')));

      if (!formats.length) continue;

      // Prefer audio-only mp4/m4a or webm with highest bitrate
      const audioOnly = formats.filter((f) => String(f.mime_type || '').startsWith('audio/'));
      const pool = audioOnly.length ? audioOnly : formats;
      pool.sort((a, b) => {
        const aMp4 = String(a.mime_type || '').includes('mp4') ? 1 : 0;
        const bMp4 = String(b.mime_type || '').includes('mp4') ? 1 : 0;
        if (aMp4 !== bMp4) return bMp4 - aMp4;
        return (b.bitrate || 0) - (a.bitrate || 0);
      });

      for (const fmt of pool) {
        let url = null;
        try {
          url = await fmt.decipher(yt.session.player);
        } catch {
          url = fmt.url || null;
        }
        if (url && typeof url === 'string' && url.startsWith('http')) {
          return {
            url,
            mimeType: (fmt.mime_type || 'audio/mp4').split(';')[0].trim(),
            bitrate: fmt.bitrate || 0,
            durationSec: Number(info.basic_info?.duration || 0),
          };
        }
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (loginRequiredReason) {
    const err = new Error(`AUTH_REQUIRED: ${loginRequiredReason}`);
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  throw lastError || new Error(`No se encontró un flujo de audio para ${videoId}`);
}

function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
  for (const raw of lrcText.split(/\r?\n/)) {
    const match = raw.match(regex);
    if (!match) continue;
    const min = Number(match[1]);
    const sec = Number(match[2]);
    const frac = match[3] ? Number(match[3].padEnd(3, '0')) / 1000 : 0;
    const text = match[4].trim();
    lines.push({ time: min * 60 + sec + frac, text });
  }
  return lines.sort((a, b) => a.time - b.time);
}

async function getLyrics(track) {
  const title = String(track?.title || '').trim();
  const artist = String(track?.artist || '').split(',')[0].trim();
  const duration = Math.round(Number(track?.durationSec || 0));

  if (title && artist) {
    try {
      const params = new URLSearchParams({
        track_name: title,
        artist_name: artist,
      });
      if (duration > 0) params.set('duration', String(duration));
      const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers: { 'User-Agent': 'PeachDesktop/1.1.4' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.syncedLyrics) {
          return { synced: true, lines: parseLrc(data.syncedLyrics), source: 'LRCLIB' };
        }
        if (data?.plainLyrics) {
          return {
            synced: false,
            lines: data.plainLyrics.split(/\r?\n/).map((text) => ({ time: -1, text })),
            source: 'LRCLIB',
          };
        }
      }
    } catch {
      // fall through to search
    }

    try {
      const q = new URLSearchParams({ q: `${title} ${artist}` });
      const res = await fetch(`https://lrclib.net/api/search?${q.toString()}`, {
        headers: { 'User-Agent': 'PeachDesktop/1.1.4' },
      });
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length) {
          const best = list.find((x) => x.syncedLyrics) || list.find((x) => x.plainLyrics);
          if (best?.syncedLyrics) {
            return { synced: true, lines: parseLrc(best.syncedLyrics), source: 'LRCLIB' };
          }
          if (best?.plainLyrics) {
            return {
              synced: false,
              lines: best.plainLyrics.split(/\r?\n/).map((text) => ({ time: -1, text })),
              source: 'LRCLIB',
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  return { synced: false, lines: [], source: '' };
}

module.exports = {
  setCookie,
  setOAuthCredentials,
  startOAuthSignIn,
  signOut,
  getAuthStatus,
  getHome,
  getExplore,
  search,
  getAlbum,
  getPlaylist,
  getRelated,
  getStreamInfo,
  getLyrics,
};
