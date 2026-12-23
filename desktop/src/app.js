const api = window.peachAPI;

const ACCENT_PRESETS = [
  '#EFB8C8', // Peach default
  '#FF6B8A',
  '#FF9F43',
  '#4FD1C5',
  '#5B9BFF',
  '#A78BFA',
  '#34D399',
];

const state = {
  view: 'home',
  searchFilter: 'all',
  searchQuery: '',
  searchResults: null,
  homeShelves: null,
  exploreShelves: null,
  detail: null, // { type: 'album'|'playlist'|'user-playlist', id, title, subtitle, thumbnail, tracks }

  queue: [],
  queueIndex: -1,
  currentTrack: null,
  isPlaying: false,
  playerTime: 0,
  playerDuration: 0,
  playerMuted: false,
  shuffle: false,
  repeat: 'off', // 'off' | 'all' | 'one'
  lyrics: { synced: false, lines: [], source: '' },
  activeLyricIndex: -1,
  npTab: 'player',

  likedTracks: [],
  playlists: [],
  history: [],
  auth: {
    loggedIn: false,
    updatedAt: null,
  },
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

  showRemainingTime: true,
  showMusicVideo: true,
  isMiniMode: false,
  sleepTimerId: null,
  sleepEndsAt: 0,
  seeking: false,
};

const el = (id) => document.getElementById(id);
const audio = el('audioEl');
const viewContainer = el('viewContainer');

let toastTimer = null;
function showToast(message) {
  const t = el('toast');
  t.textContent = message;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function isLiked(videoId) {
  return Boolean(videoId && state.likedTracks.some((t) => t.videoId === videoId));
}

function applySettings() {
  const { theme, accentColor, glassIntensity, glassBlur, glassVibrancy, glassTintStrength } = state.settings;
  document.documentElement.setAttribute('data-theme', theme || 'dark');
  document.documentElement.style.setProperty('--accent', accentColor || '#EFB8C8');
  document.documentElement.style.setProperty('--accent-soft', hexToRgba(accentColor || '#EFB8C8', glassTintStrength ?? 0.22));
  const blur = Number.isFinite(glassBlur) ? Math.round(glassBlur) : Math.round(12 + (glassIntensity ?? 0.72) * 32);
  const vib = Number.isFinite(glassVibrancy) ? Math.round(glassVibrancy) : 150;
  document.documentElement.style.setProperty('--glass-blur', `${blur}px`);
  document.documentElement.style.setProperty('--glass-vibrancy', `${vib}%`);
  document.documentElement.style.setProperty('--glass-alpha', String(glassIntensity ?? 0.72));
  audio.volume = Math.max(0, Math.min(1, state.settings.volume ?? 0.85));
  api.playerSetVolume?.(audio.volume);
  el('volumeSlider').value = String(audio.volume);
}

function hslToHex(h, s = 78, l = 72) {
  const hh = ((h % 360) + 360) % 360;
  const ss = s / 100;
  const ll = l / 100;
  const k = (n) => (n + hh / 30) % 12;
  const a = ss * Math.min(ll, 1 - ll);
  const f = (n) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x) => Math.round(255 * f(x)).toString(16).padStart(2, '0');
  return `#${toHex(0)}${toHex(8)}${toHex(4)}`;
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

function closeContextMenu() {
  const menu = el('contextMenu');
  if (menu) menu.classList.add('hidden');
}

function openTrackContextMenu(event, track) {
  event.stopPropagation();
  const menu = el('contextMenu');
  if (!menu || !track?.videoId) return;
  const liked = isLiked(track.videoId);
  menu.innerHTML = `
    <button class="context-menu-item" data-cm="play">▶ Reproducir ahora</button>
    <button class="context-menu-item" data-cm="next">↳ Reproducir siguiente</button>
    <button class="context-menu-item" data-cm="queue">＋ Agregar a la cola</button>
    <div class="context-menu-sep"></div>
    <button class="context-menu-item" data-cm="like">${liked ? '♥ Quitar de Favoritos' : '♡ Agregar a Favoritos'}</button>
    <button class="context-menu-item" data-cm="playlist">♫ Agregar a playlist</button>
  `;
  menu.classList.remove('hidden');
  const x = Math.min(window.innerWidth - 230, Math.max(12, event.clientX));
  const y = Math.min(window.innerHeight - 240, Math.max(12, event.clientY));
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;

  menu.querySelectorAll('[data-cm]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.dataset.cm;
      closeContextMenu();
      if (act === 'play') playQueue([track], 0);
      else if (act === 'next') {
        const insertAt = state.queueIndex >= 0 ? state.queueIndex + 1 : state.queue.length;
        state.queue.splice(insertAt, 0, track);
        renderQueue();
        showToast('Se reproducirá a continuación');
      } else if (act === 'queue') {
        state.queue.push(track);
        renderQueue();
        showToast('Agregada a la cola');
      } else if (act === 'like') {
        toggleLike(track);
      } else if (act === 'playlist') {
        openAddToPlaylistModal(track);
      }
    });
  });
}

function hexToRgba(hex, alpha) {
  const clean = String(hex || '').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(239, 184, 200, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

async function extractAccentFromImage(url) {
  if (!state.settings.dynamicAccent || !url) return;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const rr = data[i], gg = data[i + 1], bb = data[i + 2];
      const max = Math.max(rr, gg, bb);
      const min = Math.min(rr, gg, bb);
      const sat = max - min;
      if (sat > 24 && max > 50 && max < 245) {
        r += rr; g += gg; b += bb; count++;
      }
    }
    if (count > 4) {
      const toHex = (n) => Math.max(0, Math.min(255, Math.round(n / count))).toString(16).padStart(2, '0');
      const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
      document.documentElement.style.setProperty('--accent', hex);
      document.documentElement.style.setProperty('--accent-soft', hexToRgba(hex, 0.24));
    }
  } catch {
    // Keep current accent if CORS blocks canvas read
  }
}

async function persist(patch) {
  const updated = await api.saveStore(patch);
  state.likedTracks = updated.likedTracks;
  state.playlists = updated.playlists;
  state.history = updated.history;
  state.settings = updated.settings;
  renderSidebarPlaylists();
  el('favCount').textContent = String(state.likedTracks.length);
}

function renderSidebarPlaylists() {
  const container = el('sidebarPlaylists');
  if (!state.playlists.length) {
    container.innerHTML = `<div style="padding:6px 12px;font-size:12px;color:var(--text-dim);">Sin playlists aún</div>`;
    return;
  }
  container.innerHTML = state.playlists.map((pl) => `
    <button class="nav-item ${state.view === 'detail' && state.detail?.id === pl.id ? 'active' : ''}" data-playlist-id="${escapeHtml(pl.id)}">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(pl.name)}</span>
      <span class="nav-count">${pl.tracks.length}</span>
    </button>
  `).join('');
  container.querySelectorAll('[data-playlist-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pl = state.playlists.find((p) => p.id === btn.dataset.playlistId);
      if (pl) openUserPlaylist(pl);
    });
  });
}

function setActiveNav(view) {
  state.view = view;
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  document.querySelectorAll('.floating-nav .fnav-tab[data-view]').forEach((btn) => {
    const active = btn.dataset.view === view || (btn.dataset.view === 'library' && (view === 'favorites' || view === 'history'));
    btn.classList.toggle('active', active);
  });
  renderSidebarPlaylists();
}

function openLoading(title) {
  viewContainer.innerHTML = `
    <div class="page-header"><h1>${escapeHtml(title)}</h1></div>
    <div class="state-box glass"><div class="spinner"></div>Cargando desde YouTube Music...</div>
  `;
}

function openError(title, message) {
  viewContainer.innerHTML = `
    <div class="page-header"><h1>${escapeHtml(title)}</h1></div>
    <div class="state-box glass">
      <p>${escapeHtml(message)}</p>
      <button class="pill-btn primary" id="btnRetryView">Reintentar</button>
    </div>
  `;
  el('btnRetryView')?.addEventListener('click', () => navigate(state.view));
}

function renderCardGrid(items) {
  return `
    <div class="card-grid">
      ${items.map((item, idx) => `
        <div class="media-card" data-idx="${idx}">
          <div class="card-cover-wrap ${item.kind === 'artist' ? 'round' : ''}">
            <img class="card-cover" src="${escapeHtml(item.thumbnail || '../assets/logo.png')}" loading="lazy" alt="${escapeHtml(item.title)}">
            ${item.videoId ? `<button class="card-play-btn" title="Reproducir"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg></button>` : ''}
          </div>
          <div class="card-title">${escapeHtml(item.title)}</div>
          <div class="card-subtitle">${escapeHtml(item.artist || item.album || '')}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderHeroShelf(items) {
  return `
    <div class="hero-row">
      ${items.slice(0, 10).map((item, idx) => `
        <div class="hero-card" data-idx="${idx}">
          <img src="${escapeHtml(item.thumbnail || '../assets/logo.png')}" loading="lazy" alt="${escapeHtml(item.title)}">
          <div class="hero-scrim">
            <div class="hero-title">${escapeHtml(item.title)}</div>
            <div class="hero-artist">${escapeHtml(item.artist || item.album || '')}</div>
            ${item.videoId ? `<button class="hero-play" title="Reproducir"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg></button>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderFypShelf(items) {
  const songs = items.filter((i) => i.videoId).slice(0, 15);
  return `
    <div class="fyp-scroll">
      ${songs.map((item, idx) => `
        <div class="fyp-row ${state.currentTrack?.videoId === item.videoId ? 'playing' : ''}" data-fyp-idx="${idx}">
          <img src="${escapeHtml(item.thumbnail || '../assets/logo.png')}" loading="lazy" alt="">
          <div class="fyp-meta">
            <div class="fyp-title">${escapeHtml(item.title)}</div>
            <div class="fyp-artist">${escapeHtml(item.artist)}</div>
          </div>
          <button class="track-more-btn" data-fyp-more="${idx}" title="Opciones">⋯</button>
        </div>
      `).join('')}
    </div>
  `;
}

function bindCardEvents(container, items) {
  container.querySelectorAll('.media-card, .hero-card').forEach((card) => {
    const item = items[Number(card.dataset.idx)];
    if (!item) return;
    card.addEventListener('click', async () => {
      if (item.videoId && (item.kind === 'song' || item.kind === 'video')) {
        const songPool = items.filter((i) => i.videoId);
        const startIdx = Math.max(0, songPool.findIndex((i) => i.videoId === item.videoId));
        await playQueue(songPool, startIdx);
      } else if (item.kind === 'album' && item.browseId) {
        await openAlbum(item.browseId);
      } else if (item.kind === 'playlist' && item.browseId) {
        await openPlaylist(item.browseId);
      } else if (item.kind === 'artist') {
        el('globalSearchInput').value = item.title;
        await runSearch(item.title, 'songs');
      }
    });
  });
}

function renderTrackList(tracks, options = {}) {
  if (!tracks.length) {
    return `<div class="state-box glass">${escapeHtml(options.emptyText || 'No hay canciones aquí todavía.')}</div>`;
  }
  return `
    <div class="track-list">
      ${tracks.map((t, idx) => {
        const playing = state.currentTrack?.videoId === t.videoId;
        const liked = isLiked(t.videoId);
        return `
          <div class="track-row ${playing ? 'playing' : ''}" data-track-idx="${idx}">
            <div class="track-index">${playing ? '♪' : idx + 1}</div>
            <img class="track-thumb" src="${escapeHtml(t.thumbnail || '../assets/logo.png')}" loading="lazy" alt="">
            <div class="track-title-wrap">
              <div class="track-title">${escapeHtml(t.title)}</div>
              <div class="track-artist">${escapeHtml(t.artist)}</div>
            </div>
            <div class="track-album">${escapeHtml(t.album || '')}</div>
            <button class="icon-btn like-btn ${liked ? 'liked' : ''}" data-act="like" title="Favorito">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-4.5-9.2-8.7C1 8.8 3.2 5 7 5c2.1 0 3.7 1.1 5 2.7C13.3 6.1 14.9 5 17 5c3.8 0 6 3.8 4.2 7.3C19 16.5 12 21 12 21Z"/></svg>
            </button>
            <button class="icon-btn" data-act="add-pl" title="Agregar a playlist">+</button>
            <button class="track-more-btn" data-act="more" title="Más opciones">⋯</button>
            <div class="track-duration">${escapeHtml(t.durationText || formatTime(t.durationSec))}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function bindTrackListEvents(container, tracks, onRemoved) {
  container.querySelectorAll('.track-row').forEach((row) => {
    const idx = Number(row.dataset.trackIdx);
    const track = tracks[idx];
    row.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (btn) {
        e.stopPropagation();
        if (btn.dataset.act === 'like') toggleLike(track, () => {
          btn.classList.toggle('liked', isLiked(track.videoId));
          if (onRemoved) onRemoved();
        });
        else if (btn.dataset.act === 'add-pl') openAddToPlaylistModal(track);
        else if (btn.dataset.act === 'more') openTrackContextMenu(e, track);
        return;
      }
      playQueue(tracks, idx);
    });
  });
}

async function renderHome() {
  if (!state.homeShelves) {
    openLoading('Para ti');
    try {
      const data = await api.getHome();
      state.homeShelves = data.shelves || [];
    } catch (err) {
      openError('Para ti', err?.message || 'No se pudo cargar el inicio.');
      return;
    }
  }
  const shelves = state.homeShelves;
  const heroShelf = shelves[0];
  const fypItems = shelves.flatMap((s) => s.items).filter((i) => i.videoId);
  const uniqueFyp = [];
  const seenIds = new Set();
  for (const item of fypItems) {
    if (!seenIds.has(item.videoId)) {
      seenIds.add(item.videoId);
      uniqueFyp.push(item);
    }
  }
  const restShelves = shelves.slice(1);

  viewContainer.innerHTML = `
    <section class="shelf" data-shelf-hero="0">
      <div class="page-header" style="margin-bottom:10px;">
        <div class="greeting-sub">${getGreeting()}</div>
        <button class="pill-btn" id="btnRefreshHome" style="padding:5px 12px;font-size:12px;">Actualizar</button>
      </div>
      ${heroShelf ? renderHeroShelf(heroShelf.items) : ''}
    </section>
    ${uniqueFyp.length >= 3 ? `
      <section class="shelf" id="fypShelf">
        <h2 class="shelf-title">FYP · Hecho para ti</h2>
        ${renderFypShelf(uniqueFyp)}
      </section>
    ` : ''}
    ${restShelves.map((shelf, sIdx) => `
      <section class="shelf" data-shelf="${sIdx}">
        <h2 class="shelf-title">${sIdx === 0 ? 'Radar de playlists' : escapeHtml(shelf.title)}</h2>
        ${renderCardGrid(shelf.items)}
      </section>
    `).join('')}
  `;
  el('btnRefreshHome')?.addEventListener('click', () => {
    state.homeShelves = null;
    renderHome();
  });
  if (heroShelf) {
    const heroNode = viewContainer.querySelector('[data-shelf-hero="0"]');
    if (heroNode) bindCardEvents(heroNode, heroShelf.items);
  }
  const fypNode = el('fypShelf');
  if (fypNode) {
    const fypSlice = uniqueFyp.slice(0, 15);
    fypNode.querySelectorAll('.fyp-row').forEach((row) => {
      const idx = Number(row.dataset.fypIdx);
      row.addEventListener('click', (e) => {
        const more = e.target.closest('[data-fyp-more]');
        if (more) {
          openTrackContextMenu(e, fypSlice[idx]);
          return;
        }
        playQueue(fypSlice, idx);
      });
    });
  }
  restShelves.forEach((shelf, sIdx) => {
    const node = viewContainer.querySelector(`[data-shelf="${sIdx}"]`);
    if (node) bindCardEvents(node, shelf.items);
  });
}

async function renderExplore() {
  if (!state.exploreShelves) {
    openLoading('Explorar');
    try {
      const data = await api.getExplore();
      state.exploreShelves = data.shelves || [];
    } catch (err) {
      openError('Explorar', err?.message || 'No se pudo cargar Explorar.');
      return;
    }
  }
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Explorar</h1>
        <p>Tendencias, novedades y listas destacadas</p>
      </div>
    </div>
    ${state.exploreShelves.map((shelf, sIdx) => `
      <section class="shelf" data-shelf="${sIdx}">
        <h2 class="shelf-title">${escapeHtml(shelf.title)}</h2>
        ${renderCardGrid(shelf.items)}
      </section>
    `).join('')}
  `;
  state.exploreShelves.forEach((shelf, sIdx) => {
    const node = viewContainer.querySelector(`[data-shelf="${sIdx}"]`);
    if (node) bindCardEvents(node, shelf.items);
  });
}

async function runSearch(query, filter = state.searchFilter) {
  const q = String(query || '').trim();
  state.searchQuery = q;
  state.searchFilter = filter;
  setActiveNav('search');
  if (!q) {
    renderSearchView();
    return;
  }
  openLoading(`Buscando "${q}"`);
  try {
    state.searchResults = await api.search(q, filter);
    renderSearchView();
  } catch (err) {
    openError('Buscar', err?.message || 'Error al buscar en YouTube Music.');
  }
}

function renderSearchView() {
  const filters = [
    { id: 'all', label: 'Todo' },
    { id: 'songs', label: 'Canciones' },
    { id: 'albums', label: 'Álbumes' },
    { id: 'artists', label: 'Artistas' },
    { id: 'playlists', label: 'Playlists' },
  ];
  const res = state.searchResults;
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Buscar</h1>
        <p>${state.searchQuery ? `Resultados para "${escapeHtml(state.searchQuery)}"` : 'Escribe en la barra superior para buscar en YouTube Music'}</p>
      </div>
    </div>
    <div class="filter-pills">
      ${filters.map((f) => `<button class="pill-btn ${state.searchFilter === f.id ? 'active' : ''}" data-filter="${f.id}">${f.label}</button>`).join('')}
    </div>
    <div id="searchBody"></div>
  `;
  viewContainer.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.searchQuery) runSearch(state.searchQuery, btn.dataset.filter);
      else {
        state.searchFilter = btn.dataset.filter;
        renderSearchView();
      }
    });
  });

  const body = el('searchBody');
  if (!res) {
    body.innerHTML = `<div class="state-box glass">Busca tu canción, artista o álbum favorito.</div>`;
    return;
  }
  const hasAny = res.songs?.length || res.albums?.length || res.artists?.length || res.playlists?.length;
  if (!hasAny) {
    body.innerHTML = `<div class="state-box glass">No se encontraron resultados.</div>`;
    return;
  }

  let html = '';
  if (res.songs?.length) {
    html += `<section class="shelf" id="srSongs"><h2 class="shelf-title">Canciones</h2>${renderTrackList(res.songs)}</section>`;
  }
  if (res.albums?.length) {
    html += `<section class="shelf" id="srAlbums"><h2 class="shelf-title">Álbumes</h2>${renderCardGrid(res.albums)}</section>`;
  }
  if (res.artists?.length) {
    html += `<section class="shelf" id="srArtists"><h2 class="shelf-title">Artistas</h2>${renderCardGrid(res.artists)}</section>`;
  }
  if (res.playlists?.length) {
    html += `<section class="shelf" id="srPlaylists"><h2 class="shelf-title">Playlists</h2>${renderCardGrid(res.playlists)}</section>`;
  }
  body.innerHTML = html;

  if (res.songs?.length) bindTrackListEvents(el('srSongs'), res.songs);
  if (res.albums?.length) bindCardEvents(el('srAlbums'), res.albums);
  if (res.artists?.length) bindCardEvents(el('srArtists'), res.artists);
  if (res.playlists?.length) bindCardEvents(el('srPlaylists'), res.playlists);
}

async function openAlbum(browseId) {
  state.view = 'detail';
  openLoading('Álbum');
  try {
    const data = await api.getAlbum(browseId);
    state.detail = { type: 'album', ...data };
    renderDetail();
  } catch (err) {
    openError('Álbum', err?.message || 'No se pudo cargar el álbum.');
  }
}

async function openPlaylist(playlistId) {
  state.view = 'detail';
  openLoading('Playlist');
  try {
    const data = await api.getPlaylist(playlistId);
    state.detail = { type: 'playlist', ...data };
    renderDetail();
  } catch (err) {
    openError('Playlist', err?.message || 'No se pudo cargar la playlist.');
  }
}

function openUserPlaylist(pl) {
  state.view = 'detail';
  state.detail = {
    type: 'user-playlist',
    id: pl.id,
    title: pl.name,
    subtitle: `${pl.tracks.length} canciones • Playlist local`,
    thumbnail: pl.tracks[0]?.thumbnail || '../assets/logo.png',
    tracks: pl.tracks,
  };
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((b) => b.classList.remove('active'));
  renderSidebarPlaylists();
  renderDetail();
}

function renderDetail() {
  const d = state.detail;
  if (!d) return;
  viewContainer.innerHTML = `
    <div class="detail-hero glass">
      <img class="detail-cover" src="${escapeHtml(d.thumbnail || '../assets/logo.png')}" alt="">
      <div class="detail-meta">
        <h1>${escapeHtml(d.title)}</h1>
        <p>${escapeHtml(d.subtitle || `${d.tracks.length} canciones`)}</p>
        <div class="detail-actions">
          <button class="pill-btn primary" id="btnDetailPlay">Reproducir</button>
          <button class="pill-btn" id="btnDetailShuffle">Aleatorio</button>
          ${d.type === 'user-playlist' ? `<button class="pill-btn" id="btnDeletePl" style="color:var(--danger);">Eliminar playlist</button>` : ''}
        </div>
      </div>
    </div>
    <div id="detailTracks">${renderTrackList(d.tracks)}</div>
  `;
  el('btnDetailPlay')?.addEventListener('click', () => {
    if (d.tracks.length) playQueue(d.tracks, 0);
  });
  el('btnDetailShuffle')?.addEventListener('click', () => {
    if (!d.tracks.length) return;
    state.shuffle = true;
    updateControlIndicators();
    const copy = [...d.tracks].sort(() => Math.random() - 0.5);
    playQueue(copy, 0);
  });
  el('btnDeletePl')?.addEventListener('click', async () => {
    const next = state.playlists.filter((p) => p.id !== d.id);
    await persist({ playlists: next });
    showToast('Playlist eliminada');
    navigate('home');
  });
  bindTrackListEvents(el('detailTracks'), d.tracks);
}

function renderFavorites() {
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Favoritos</h1>
        <p>${state.likedTracks.length} canciones guardadas</p>
      </div>
      ${state.likedTracks.length ? `<button class="pill-btn primary" id="btnPlayFavs">Reproducir todo</button>` : ''}
    </div>
    <div id="favList">${renderTrackList(state.likedTracks, { emptyText: 'Pulsa el corazón en cualquier canción para guardarla aquí.' })}</div>
  `;
  el('btnPlayFavs')?.addEventListener('click', () => playQueue(state.likedTracks, 0));
  bindTrackListEvents(el('favList'), state.likedTracks, () => renderFavorites());
}

function renderHistory() {
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Recientes</h1>
        <p>Últimas canciones reproducidas en PC</p>
      </div>
      ${state.history.length ? `<button class="pill-btn" id="btnClearHistory">Limpiar historial</button>` : ''}
    </div>
    <div id="histList">${renderTrackList(state.history, { emptyText: 'Aún no has reproducido ninguna canción.' })}</div>
  `;
  el('btnClearHistory')?.addEventListener('click', async () => {
    await persist({ history: [] });
    renderHistory();
  });
  bindTrackListEvents(el('histList'), state.history);
}

function renderSettings() {
  const s = state.settings;
  const remainingMin = state.sleepEndsAt > Date.now()
    ? Math.ceil((state.sleepEndsAt - Date.now()) / 60000)
    : 0;
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Ajustes</h1>
        <p>Personaliza la interfaz Liquid Glass de Peach para PC</p>
      </div>
    </div>

    <div class="settings-group glass">
      <h3>Cristal Liquid Glass</h3>
      <div class="crystal-preview">
        <div class="crystal-preview-circle">☰</div>
        <div class="crystal-preview-bar">
          <span>⌕</span>
          <span>Vista previa en vivo</span>
        </div>
      </div>
      <div class="setting-row">
        <div><strong>Tema</strong><small>Elige entre modo oscuro y claro</small></div>
        <div class="filter-pills" style="margin:0;">
          <button class="pill-btn ${s.theme === 'dark' ? 'active' : ''}" data-theme-set="dark">Oscuro</button>
          <button class="pill-btn ${s.theme === 'light' ? 'active' : ''}" data-theme-set="light">Claro</button>
        </div>
      </div>
      <div class="setting-row">
        <div><strong>Desenfoque</strong><small>${Math.round(s.glassBlur ?? 28)} px de escarcha</small></div>
        <input id="blurSlider" type="range" min="4" max="48" step="1" value="${Math.round(s.glassBlur ?? 28)}" class="glass-slider" style="max-width:180px;">
      </div>
      <div class="setting-row">
        <div><strong>Vibrancia</strong><small>${Math.round(s.glassVibrancy ?? 150)}% de saturación del fondo</small></div>
        <input id="vibrancySlider" type="range" min="80" max="240" step="5" value="${Math.round(s.glassVibrancy ?? 150)}" class="glass-slider" style="max-width:180px;">
      </div>
      <div class="setting-row">
        <div><strong>Opacidad de la película</strong><small>${Math.round((s.glassIntensity ?? 0.72) * 100)}% translucidez</small></div>
        <input id="glassSlider" type="range" min="0.1" max="1" step="0.05" value="${s.glassIntensity}" class="glass-slider" style="max-width:180px;">
      </div>
      <div class="setting-row">
        <div><strong>Tinte de color</strong><small>Desliza el espectro o elige un preset</small></div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;">
          <input id="hueSlider" type="range" min="0" max="360" value="340" class="hue-slider">
          <div class="swatch-row">
            ${ACCENT_PRESETS.map((c) => `<button class="swatch ${s.accentColor.toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-accent="${c}" style="background:${c}" title="${c}"></button>`).join('')}
            <input id="customAccent" type="color" value="${escapeHtml(s.accentColor)}" style="width:28px;height:28px;border:none;background:none;cursor:pointer;">
          </div>
        </div>
      </div>
      <div class="setting-row">
        <div><strong>Acento dinámico</strong><small>Extrae el color de acento de la portada actual</small></div>
        <button id="toggleDynamicAccent" class="toggle ${s.dynamicAccent ? 'on' : ''}"></button>
      </div>
    </div>

    <div class="settings-group glass">
      <h3>Cuenta de YouTube Music</h3>
      <div class="setting-row">
        <div>
          <strong>${state.auth.loggedIn ? 'Sesión conectada' : 'Sin sesión iniciada'}</strong>
          <small>${state.auth.loggedIn ? 'Tu cuenta está vinculada para reproducir sin bloqueos anti-bot.' : 'YouTube suele pedir iniciar sesión para permitir reproducir audio.'}</small>
        </div>
        ${state.auth.loggedIn
          ? `<button class="pill-btn" id="btnSettingsLogout">Cerrar sesión</button>`
          : `<button class="pill-btn primary" id="btnSettingsLogin">Iniciar sesión</button>`}
      </div>
    </div>

    <div class="settings-group glass">
      <h3>Reproducción</h3>
      <div class="setting-row">
        <div><strong>Temporizador de apagado</strong><small>${remainingMin ? `Se pausará en ~${remainingMin} min` : 'Desactivado'}</small></div>
        <div class="filter-pills" style="margin:0;">
          <button class="pill-btn" data-sleep="0">Off</button>
          <button class="pill-btn" data-sleep="15">15m</button>
          <button class="pill-btn" data-sleep="30">30m</button>
          <button class="pill-btn" data-sleep="60">60m</button>
        </div>
      </div>
    </div>

    <div class="settings-group glass">
      <h3>Atajos de teclado</h3>
      <div class="setting-row"><div><strong>Espacio</strong><small>Reproducir / Pausar</small></div><span class="nav-count">Space</span></div>
      <div class="setting-row"><div><strong>Buscar</strong><small>Enfocar barra de búsqueda</small></div><span class="nav-count">Ctrl + K</span></div>
      <div class="setting-row"><div><strong>Adelantar / Retroceder</strong><small>5 segundos</small></div><span class="nav-count">← / →</span></div>
      <div class="setting-row"><div><strong>Letras / Cola</strong><small>Abrir panel rápidamente</small></div><span class="nav-count">L / Q</span></div>
    </div>

    <div class="settings-group glass">
      <h3>Acerca de Peach Desktop</h3>
      <div class="setting-row">
        <div><strong>Peach v1.1.4 • Port para PC</strong><small>La versión de Android se mantiene intacta en app/ e innertube/</small></div>
        <button class="pill-btn" id="btnOpenRepo">GitHub</button>
      </div>
    </div>
  `;

  viewContainer.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await persist({ settings: { theme: btn.dataset.themeSet } });
      applySettings();
      renderSettings();
    });
  });

  viewContainer.querySelectorAll('[data-accent]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await persist({ settings: { accentColor: btn.dataset.accent } });
      applySettings();
      renderSettings();
    });
  });

  el('customAccent')?.addEventListener('change', async (e) => {
    await persist({ settings: { accentColor: e.target.value } });
    applySettings();
    renderSettings();
  });

  el('toggleDynamicAccent')?.addEventListener('click', async () => {
    const next = !state.settings.dynamicAccent;
    await persist({ settings: { dynamicAccent: next } });
    applySettings();
    if (next && state.currentTrack?.thumbnail) extractAccentFromImage(state.currentTrack.thumbnail);
    renderSettings();
  });

  el('glassSlider')?.addEventListener('input', (e) => {
    state.settings.glassIntensity = Number(e.target.value);
    applySettings();
  });
  el('glassSlider')?.addEventListener('change', async (e) => {
    await persist({ settings: { glassIntensity: Number(e.target.value) } });
  });
  el('blurSlider')?.addEventListener('input', (e) => {
    state.settings.glassBlur = Number(e.target.value);
    applySettings();
  });
  el('blurSlider')?.addEventListener('change', async (e) => {
    await persist({ settings: { glassBlur: Number(e.target.value) } });
    renderSettings();
  });
  el('vibrancySlider')?.addEventListener('input', (e) => {
    state.settings.glassVibrancy = Number(e.target.value);
    applySettings();
  });
  el('vibrancySlider')?.addEventListener('change', async (e) => {
    await persist({ settings: { glassVibrancy: Number(e.target.value) } });
    renderSettings();
  });
  el('hueSlider')?.addEventListener('input', (e) => {
    state.settings.accentColor = hslToHex(Number(e.target.value));
    applySettings();
  });
  el('hueSlider')?.addEventListener('change', async (e) => {
    await persist({ settings: { accentColor: hslToHex(Number(e.target.value)) } });
    renderSettings();
  });

  viewContainer.querySelectorAll('[data-sleep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const minutes = Number(btn.dataset.sleep);
      setSleepTimer(minutes);
      renderSettings();
    });
  });

  el('btnSettingsLogin')?.addEventListener('click', () => handleYouTubeLogin());
  el('btnSettingsLogout')?.addEventListener('click', () => handleYouTubeLogout());

  el('btnOpenRepo')?.addEventListener('click', () => {
    api.openExternal('https://github.com/Leo-commitsz/Peach');
  });
}

function setSleepTimer(minutes) {
  clearTimeout(state.sleepTimerId);
  state.sleepTimerId = null;
  state.sleepEndsAt = 0;
  const badge = el('btnSleepBadge');
  if (!minutes) {
    badge.classList.add('hidden');
    showToast('Temporizador desactivado');
    return;
  }
  state.sleepEndsAt = Date.now() + minutes * 60 * 1000;
  badge.textContent = `☾ ${minutes} min`;
  badge.classList.remove('hidden');
  state.sleepTimerId = setTimeout(() => {
    api.playerPause?.();
    audio.pause();
    state.sleepEndsAt = 0;
    badge.classList.add('hidden');
    showToast('Temporizador finalizado: reproducción pausada');
  }, minutes * 60 * 1000);
  showToast(`Se pausará en ${minutes} minutos`);
}

function renderLibrary() {
  viewContainer.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Biblioteca</h1>
        <p>${state.likedTracks.length} favoritos • ${state.playlists.length} playlists • ${state.history.length} recientes</p>
      </div>
      <button class="pill-btn primary" id="btnLibNewPlaylist">＋ Nueva playlist</button>
    </div>
    <div class="library-tabs">
      <button class="pill-btn" id="btnLibFavs">Favoritos (${state.likedTracks.length})</button>
      <button class="pill-btn" id="btnLibHistory">Recientes (${state.history.length})</button>
    </div>
    <h2 class="library-section-title">Tus playlists</h2>
    <div id="libPlaylists">
      ${state.playlists.length
        ? `<div class="card-grid">${state.playlists.map((pl, idx) => `
            <div class="media-card" data-lib-pl="${idx}">
              <div class="card-cover-wrap"><img class="card-cover" src="${escapeHtml(pl.tracks[0]?.thumbnail || '../assets/logo.png')}" alt=""></div>
              <div class="card-title">${escapeHtml(pl.name)}</div>
              <div class="card-subtitle">${pl.tracks.length} canciones</div>
            </div>
          `).join('')}</div>`
        : `<div class="state-box glass">Aún no tienes playlists. Crea una con el botón de arriba.</div>`}
    </div>
    <h2 class="library-section-title">Favoritos recientes</h2>
    <div id="libFavTracks">${renderTrackList(state.likedTracks.slice(0, 10), { emptyText: 'Pulsa el corazón en cualquier canción para guardarla aquí.' })}</div>
  `;
  el('btnLibNewPlaylist')?.addEventListener('click', () => openCreatePlaylistModal(() => renderLibrary()));
  el('btnLibFavs')?.addEventListener('click', () => navigate('favorites'));
  el('btnLibHistory')?.addEventListener('click', () => navigate('history'));
  viewContainer.querySelectorAll('[data-lib-pl]').forEach((card) => {
    card.addEventListener('click', () => {
      const pl = state.playlists[Number(card.dataset.libPl)];
      if (pl) openUserPlaylist(pl);
    });
  });
  bindTrackListEvents(el('libFavTracks'), state.likedTracks.slice(0, 10), () => renderLibrary());
}

async function navigate(view) {
  setActiveNav(view);
  if (view === 'home') await renderHome();
  else if (view === 'explore') await renderExplore();
  else if (view === 'library') renderLibrary();
  else if (view === 'search') renderSearchView();
  else if (view === 'favorites') renderFavorites();
  else if (view === 'history') renderHistory();
  else if (view === 'settings') renderSettings();
}

async function playQueue(tracks, startIndex = 0) {
  if (!tracks?.length) return;
  state.queue = tracks.filter((t) => t && t.videoId);
  state.queueIndex = Math.max(0, Math.min(startIndex, state.queue.length - 1));
  await loadAndPlayTrack(state.queue[state.queueIndex]);
  renderQueue();

  // Auto-fetch related tracks if queue is short
  if (state.queue.length <= 2 && state.currentTrack?.videoId) {
    api.getRelated(state.currentTrack.videoId).then((res) => {
      if (res?.tracks?.length) {
        const seen = new Set(state.queue.map((t) => t.videoId));
        const extra = res.tracks.filter((t) => !seen.has(t.videoId));
        if (extra.length) {
          state.queue.push(...extra);
          renderQueue();
        }
      }
    }).catch(() => {});
  }
}

async function loadAndPlayTrack(track) {
  if (!track?.videoId) return;
  state.currentTrack = track;
  state.lyrics = { synced: false, lines: [], source: '' };
  state.activeLyricIndex = -1;
  updateNowPlayingUI();
  renderLyrics();

  // Add to history
  const nextHistory = [track, ...state.history.filter((t) => t.videoId !== track.videoId)].slice(0, 60);
  persist({ history: nextHistory }).catch(() => {});

  // Update ambient artwork & dynamic accent
  const artUrl = getHdArtworkUrl(track.thumbnail || '../assets/logo.png');
  el('ambientArt').style.backgroundImage = `url("${artUrl}")`;
  el('npAmbient').style.backgroundImage = `url("${artUrl}")`;
  if (state.settings.dynamicAccent) extractAccentFromImage(artUrl);

  state.playerTime = 0;
  state.playerDuration = Number(track.durationSec || 0);
  try {
    await api.playerLoad(track.videoId, state.settings.volume ?? 0.85);
    state.isPlaying = true;
    updatePlayButtons();
    syncVideoOverlayBounds();
  } catch (err) {
    const msg = String(err?.message || err || '');
    const detail = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '').trim();
    showToast(detail ? `Error: ${detail.slice(0, 72)}` : 'No se pudo reproducir esta canción');
    console.error('Playback error:', err);
  }

  // Fetch synced lyrics in parallel
  api.getLyrics(track).then((lyr) => {
    if (state.currentTrack?.videoId !== track.videoId) return;
    state.lyrics = lyr || { synced: false, lines: [], source: '' };
    renderLyrics();
  }).catch(() => {});

  // MediaSession integration for Windows media keys
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album || 'Peach',
      artwork: track.thumbnail ? [{ src: track.thumbnail, sizes: '544x544', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => api.playerPlay?.());
    navigator.mediaSession.setActionHandler('pause', () => api.playerPause?.());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
  }
}

function getHdArtworkUrl(url) {
  if (!url) return '../assets/logo.png';
  let hd = String(url);
  if (/(googleusercontent|ggpht)\.com/i.test(hd)) {
    if (/=w\d+-h\d+/i.test(hd)) {
      hd = hd.replace(/=w\d+-h\d+[^&]*/i, '=w1200-h1200-l95-rj');
    } else if (/=s\d+/i.test(hd)) {
      hd = hd.replace(/=s\d+[^&]*/i, '=s1200-l95-rj');
    }
  } else if (hd.includes('i.ytimg.com/vi/')) {
    hd = hd.replace(/\/(default|mqdefault|hqdefault|sddefault)\.jpg(\?|$)/i, '/maxresdefault.jpg$2');
  }
  return hd;
}

function updateNowPlayingUI() {
  const t = state.currentTrack;
  const cover = t?.thumbnail || '../assets/logo.png';
  const hdCover = getHdArtworkUrl(cover);
  const title = t?.title || 'Peach';
  const artist = t?.artist || 'Selecciona una canción';

  el('playerCover').src = cover;
  el('playerTitle').textContent = title;
  el('playerArtist').textContent = artist;
  const npCover = el('npCover');
  npCover.onerror = () => {
    if (npCover.src !== cover) npCover.src = cover;
    npCover.onerror = null;
  };
  npCover.src = hdCover;
  el('npTitle').textContent = title;
  el('npArtist').textContent = artist;
  if (el('lyricsCover')) el('lyricsCover').src = cover;
  if (el('lyricsTitle')) el('lyricsTitle').textContent = title;
  if (el('lyricsArtist')) el('lyricsArtist').textContent = artist;

  const liked = isLiked(t?.videoId);
  el('btnLike').classList.toggle('liked', liked);
  el('npLike').classList.toggle('liked', liked);
  updatePlayButtons();
}

function updatePlayButtons() {
  const playPath = '<path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/>';
  const pausePath = '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>';
  const svg = state.isPlaying ? pausePath : playPath;
  el('playIcon').innerHTML = svg;
  el('npPlayIcon').innerHTML = svg;
}

function updateControlIndicators() {
  el('btnShuffle').classList.toggle('active', state.shuffle);
  el('npShuffle').classList.toggle('active', state.shuffle);
  el('btnRepeat').classList.toggle('active', state.repeat !== 'off');
  el('npRepeat').classList.toggle('active', state.repeat !== 'off');
}

function togglePlayPause() {
  if (!state.currentTrack) return;
  if (state.isPlaying) {
    api.playerPause?.();
    state.isPlaying = false;
  } else {
    api.playerPlay?.();
    state.isPlaying = true;
  }
  updatePlayButtons();
}

function playNext() {
  if (!state.queue.length) return;
  if (state.repeat === 'one') {
    state.playerTime = 0;
    api.playerSeek?.(0);
    api.playerPlay?.();
    return;
  }
  if (state.shuffle && state.queue.length > 1) {
    let next;
    do { next = Math.floor(Math.random() * state.queue.length); } while (next === state.queueIndex);
    state.queueIndex = next;
  } else if (state.queueIndex + 1 < state.queue.length) {
    state.queueIndex += 1;
  } else if (state.repeat === 'all') {
    state.queueIndex = 0;
  } else {
    state.isPlaying = false;
    updatePlayButtons();
    return;
  }
  loadAndPlayTrack(state.queue[state.queueIndex]);
  renderQueue();
}

function playPrev() {
  if (!state.queue.length) return;
  if (state.playerTime > 3) {
    state.playerTime = 0;
    api.playerSeek?.(0);
    return;
  }
  state.queueIndex = state.queueIndex > 0 ? state.queueIndex - 1 : state.queue.length - 1;
  loadAndPlayTrack(state.queue[state.queueIndex]);
  renderQueue();
}

function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
  updateControlIndicators();
  const labels = { off: 'Repetición desactivada', all: 'Repetir cola', one: 'Repetir canción' };
  showToast(labels[state.repeat]);
}

async function toggleLike(track = state.currentTrack, cb) {
  if (!track?.videoId) return;
  const exists = isLiked(track.videoId);
  const next = exists
    ? state.likedTracks.filter((t) => t.videoId !== track.videoId)
    : [track, ...state.likedTracks];
  await persist({ likedTracks: next });
  updateNowPlayingUI();
  showToast(exists ? 'Eliminado de Favoritos' : 'Guardado en Favoritos');
  if (cb) cb();
}

function renderQueue() {
  const nowBox = el('queueNowPlaying');
  const listBox = el('queueList');
  if (state.currentTrack) {
    nowBox.innerHTML = `
      <div class="queue-item current">
        <img src="${escapeHtml(state.currentTrack.thumbnail || '../assets/logo.png')}" alt="">
        <div class="queue-item-meta">
          <div class="queue-item-title">${escapeHtml(state.currentTrack.title)}</div>
          <div class="queue-item-artist">${escapeHtml(state.currentTrack.artist)}</div>
        </div>
      </div>
    `;
  } else {
    nowBox.innerHTML = `<div style="font-size:12px;color:var(--text-dim);padding:6px;">Nada reproduciéndose</div>`;
  }

  const upcoming = state.queue.slice(state.queueIndex + 1);
  if (!upcoming.length) {
    listBox.innerHTML = `<div style="font-size:12px;color:var(--text-dim);padding:6px;">Cola vacía</div>`;
    return;
  }
  listBox.innerHTML = upcoming.map((t, offset) => {
    const qIdx = state.queueIndex + 1 + offset;
    return `
      <div class="queue-item" draggable="true" data-q-idx="${qIdx}">
        <img src="${escapeHtml(t.thumbnail || '../assets/logo.png')}" alt="">
        <div class="queue-item-meta">
          <div class="queue-item-title">${escapeHtml(t.title)}</div>
          <div class="queue-item-artist">${escapeHtml(t.artist)}</div>
        </div>
        <div class="queue-actions">
          ${offset > 0 ? `<button class="queue-act-btn" data-q-move="up" title="Subir">↑</button>` : ''}
          ${offset < upcoming.length - 1 ? `<button class="queue-act-btn" data-q-move="down" title="Bajar">↓</button>` : ''}
          <button class="queue-act-btn" data-q-move="remove" title="Quitar">✕</button>
        </div>
      </div>
    `;
  }).join('');

  let dragFromIdx = null;
  listBox.querySelectorAll('[data-q-idx]').forEach((item) => {
    const qIdx = Number(item.dataset.qIdx);
    item.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-q-move]');
      if (btn) {
        e.stopPropagation();
        const act = btn.dataset.qMove;
        if (act === 'remove') {
          state.queue.splice(qIdx, 1);
        } else if (act === 'up' && qIdx > state.queueIndex + 1) {
          const [moved] = state.queue.splice(qIdx, 1);
          state.queue.splice(qIdx - 1, 0, moved);
        } else if (act === 'down' && qIdx < state.queue.length - 1) {
          const [moved] = state.queue.splice(qIdx, 1);
          state.queue.splice(qIdx + 1, 0, moved);
        }
        renderQueue();
        return;
      }
      state.queueIndex = qIdx;
      loadAndPlayTrack(state.queue[state.queueIndex]);
      renderQueue();
    });
    item.addEventListener('dragstart', () => {
      dragFromIdx = qIdx;
      item.classList.add('dragging');
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      dragFromIdx = null;
    });
    item.addEventListener('dragover', (e) => e.preventDefault());
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragFromIdx === null || dragFromIdx === qIdx) return;
      const [moved] = state.queue.splice(dragFromIdx, 1);
      state.queue.splice(qIdx, 0, moved);
      dragFromIdx = null;
      renderQueue();
    });
  });
}

function renderLyrics() {
  const box = el('lyricsContainer');
  if (!state.lyrics.lines?.length) {
    box.innerHTML = `<div class="lyrics-empty">No hay letras disponibles para esta canción.</div>`;
    return;
  }
  box.innerHTML = state.lyrics.lines.map((line, i) => `
    <div class="lyric-line ${i === state.activeLyricIndex ? 'active' : ''}" data-l-idx="${i}">
      ${escapeHtml(line.text || '♪')}
    </div>
  `).join('');
  if (state.lyrics.synced) {
    box.querySelectorAll('.lyric-line').forEach((node) => {
      node.addEventListener('click', () => {
        const idx = Number(node.dataset.lIdx);
        const line = state.lyrics.lines[idx];
        if (line && line.time >= 0) {
          state.playerTime = line.time;
          api.playerSeek?.(line.time);
          api.playerPlay?.();
        }
      });
    });
  }
}

function syncLyrics(currentTime) {
  if (!state.lyrics.synced || !state.lyrics.lines.length) return;
  let active = -1;
  for (let i = 0; i < state.lyrics.lines.length; i++) {
    if (currentTime >= state.lyrics.lines[i].time) active = i;
    else break;
  }
  if (active === state.activeLyricIndex) return;
  state.activeLyricIndex = active;
  const box = el('lyricsContainer');
  box.querySelectorAll('.lyric-line').forEach((node, i) => {
    const dist = Math.abs(i - active);
    const isActive = dist === 0;
    node.classList.toggle('active', isActive);
    node.classList.toggle('dist-1', dist === 1);
    node.classList.toggle('dist-2', dist === 2);
    node.classList.toggle('dist-far', dist >= 3);
    if (isActive && !el('nowPlayingOverlay').classList.contains('hidden')) {
      const targetTop = node.offsetTop - box.clientHeight / 2 + node.clientHeight / 2;
      box.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  });
}

function syncVideoOverlayBounds() {
  const overlay = el('nowPlayingOverlay');
  const modalOpen = !el('modalBackdrop')?.classList.contains('hidden');
  const coverCard = document.querySelector('.np-cover-card');
  const shouldShow =
    Boolean(state.showMusicVideo) &&
    Boolean(state.currentTrack?.videoId) &&
    !state.isMiniMode &&
    !modalOpen &&
    overlay &&
    !overlay.classList.contains('hidden') &&
    coverCard;

  if (!shouldShow) {
    el('npCanvasBg')?.classList.remove('visible');
    api.playerSetBounds?.({ visible: false });
    return;
  }

  api.playerSetBounds?.({
    x: 0,
    y: 0,
    width: 480,
    height: 270,
    visible: true,
  });
}

function openNowPlaying(tab = 'player') {
  state.npTab = tab;
  document.body.classList.add('np-open');
  el('nowPlayingOverlay').classList.remove('hidden');
  el('npTabPlayer').classList.toggle('active', tab === 'player');
  el('npTabLyrics').classList.toggle('active', tab === 'lyrics');
  el('npToggleVideo')?.classList.toggle('active', Boolean(state.showMusicVideo));
  requestAnimationFrame(() => syncVideoOverlayBounds());
  setTimeout(syncVideoOverlayBounds, 220);
}

function closeNowPlaying() {
  document.body.classList.remove('np-open');
  el('nowPlayingOverlay').classList.add('hidden');
  api.playerSetBounds?.({ visible: false });
}

function openCreatePlaylistModal(onCreated) {
  const backdrop = el('modalBackdrop');
  const card = el('modalCard');
  card.innerHTML = `
    <h3>Nueva playlist</h3>
    <input id="plNameInput" class="modal-input" type="text" placeholder="Nombre de la playlist" autofocus>
    <div class="modal-actions">
      <button class="pill-btn" id="modalCancel">Cancelar</button>
      <button class="pill-btn primary" id="modalCreate">Crear</button>
    </div>
  `;
  backdrop.classList.remove('hidden');
  const input = el('plNameInput');
  input.focus();
  const close = () => backdrop.classList.add('hidden');
  el('modalCancel').onclick = close;
  const submit = async () => {
    const name = input.value.trim();
    if (!name) return;
    const pl = { id: `pl_${Date.now()}`, name, tracks: [] };
    await persist({ playlists: [pl, ...state.playlists] });
    close();
    showToast(`Playlist "${name}" creada`);
    if (onCreated) onCreated(pl);
  };
  el('modalCreate').onclick = submit;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

function openAddToPlaylistModal(track) {
  const backdrop = el('modalBackdrop');
  const card = el('modalCard');
  card.innerHTML = `
    <h3>Agregar a playlist</h3>
    <div style="font-size:13px;color:var(--text-muted);">${escapeHtml(track.title)} — ${escapeHtml(track.artist)}</div>
    <div id="plPicker" style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;">
      ${state.playlists.map((pl) => `<button class="nav-item" data-pick="${escapeHtml(pl.id)}">${escapeHtml(pl.name)} <span class="nav-count">${pl.tracks.length}</span></button>`).join('') || '<div style="font-size:13px;color:var(--text-dim);">Crea una playlist primero.</div>'}
    </div>
    <div class="modal-actions">
      <button class="pill-btn" id="modalCancel">Cerrar</button>
      <button class="pill-btn primary" id="modalNewPl">+ Nueva playlist</button>
    </div>
  `;
  backdrop.classList.remove('hidden');
  const close = () => backdrop.classList.add('hidden');
  el('modalCancel').onclick = close;
  el('modalNewPl').onclick = () => {
    close();
    openCreatePlaylistModal(async (pl) => {
      const next = state.playlists.map((p) => p.id === pl.id ? { ...p, tracks: [track] } : p);
      await persist({ playlists: next });
      showToast(`Agregada a "${pl.name}"`);
    });
  };
  card.querySelectorAll('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.pick;
      const target = state.playlists.find((p) => p.id === id);
      if (!target) return;
      if (target.tracks.some((t) => t.videoId === track.videoId)) {
        showToast('La canción ya está en esta playlist');
        close();
        return;
      }
      const next = state.playlists.map((p) => p.id === id ? { ...p, tracks: [...p.tracks, track] } : p);
      await persist({ playlists: next });
      showToast(`Agregada a "${target.name}"`);
      close();
    });
  });
}

function bindEvents() {
  // Window controls
  el('btnMinimize').addEventListener('click', () => api.windowControl('minimize'));
  el('btnMaximize').addEventListener('click', () => api.windowControl('maximize'));
  el('btnClose').addEventListener('click', () => api.windowControl('close'));

  // Sidebar navigation
  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });
  el('btnNewPlaylist').addEventListener('click', () => openCreatePlaylistModal());

  // Floating top nav pill & collapsible sidebar & Peach menu
  document.querySelectorAll('.floating-nav .fnav-tab[data-view], #btnTopSettings[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });
  el('btnToggleSidebar')?.addEventListener('click', () => {
    el('sidebarDrawer')?.classList.toggle('collapsed');
  });
  el('btnOpenSearch')?.addEventListener('click', () => {
    const wrap = el('inlineSearchWrap');
    if (!wrap) return;
    const isHidden = wrap.classList.contains('hidden');
    wrap.classList.toggle('hidden', !isHidden);
    if (isHidden) {
      el('globalSearchInput')?.focus();
    }
  });
  el('btnPeachMenu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = el('contextMenu');
    if (!menu) return;
    const r = e.currentTarget.getBoundingClientRect();
    menu.innerHTML = `
      <button class="context-menu-item" data-pm="auth">${state.auth?.loggedIn ? '● YouTube conectado' : '○ Conectar YouTube'}</button>
      <button class="context-menu-item" data-pm="mini">${state.isMiniMode ? 'Salir de mini reproductor' : 'Mini reproductor flotante'}</button>
      <div class="context-menu-sep"></div>
      <button class="context-menu-item" data-pm="settings">⚙ Ajustes de Cristal</button>
    `;
    menu.style.left = `${Math.max(10, r.left)}px`;
    menu.style.top = `${r.bottom + 6}px`;
    menu.classList.remove('hidden');
    menu.querySelectorAll('[data-pm]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        const act = btn.dataset.pm;
        if (act === 'auth') {
          if (state.auth?.loggedIn) navigate('settings');
          else handleYouTubeLogin(state.currentTrack);
        } else if (act === 'mini') {
          api.setMiniMode?.(!state.isMiniMode);
        } else if (act === 'settings') {
          navigate('settings');
        }
      });
    });
  });

  // Global search
  const searchInput = el('globalSearchInput');
  let searchDebounce = null;
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(searchDebounce);
      runSearch(searchInput.value);
    }
  });
  searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    if (!searchInput.value.trim()) return;
    searchDebounce = setTimeout(() => runSearch(searchInput.value), 550);
  });

  // Transport controls
  el('btnPlayPause').addEventListener('click', togglePlayPause);
  el('npPlayPause').addEventListener('click', togglePlayPause);
  el('btnNext').addEventListener('click', playNext);
  el('npNext').addEventListener('click', playNext);
  el('btnPrev').addEventListener('click', playPrev);
  el('npPrev').addEventListener('click', playPrev);
  el('btnShuffle').addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    updateControlIndicators();
  });
  el('npShuffle').addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    updateControlIndicators();
  });
  el('btnRepeat').addEventListener('click', cycleRepeat);
  el('npRepeat').addEventListener('click', cycleRepeat);
  el('btnLike').addEventListener('click', (e) => { e.stopPropagation(); toggleLike(); });
  el('npLike').addEventListener('click', () => toggleLike());

  // Seek sliders
  const bindSeek = (slider) => {
    slider.addEventListener('input', () => {
      state.seeking = true;
      const pct = Number(slider.value) / 1000;
      const preview = pct * (state.playerDuration || state.currentTrack?.durationSec || 0);
      el('timeCurrent').textContent = formatTime(preview);
      el('npTimeCurrent').textContent = formatTime(preview);
    });
    slider.addEventListener('change', () => {
      const pct = Number(slider.value) / 1000;
      const dur = state.playerDuration || state.currentTrack?.durationSec || 0;
      if (Number.isFinite(dur) && dur > 0) {
        state.playerTime = pct * dur;
        api.playerSeek?.(state.playerTime);
      }
      state.seeking = false;
    });
  };
  bindSeek(el('seekSlider'));
  bindSeek(el('npSeek'));

  // Volume
  el('volumeSlider').addEventListener('input', (e) => {
    const vol = Number(e.target.value);
    state.settings.volume = vol;
    audio.volume = vol;
    api.playerSetVolume?.(vol);
  });
  el('volumeSlider').addEventListener('change', (e) => {
    persist({ settings: { volume: Number(e.target.value) } });
  });
  el('btnMute').addEventListener('click', () => {
    state.playerMuted = !state.playerMuted;
    audio.muted = state.playerMuted;
    api.playerSetMuted?.(state.playerMuted);
    el('btnMute').classList.toggle('active', state.playerMuted);
  });

  // Queue & Now Playing overlay
  el('btnQueue').addEventListener('click', () => {
    el('queueDrawer').classList.toggle('hidden');
    el('btnQueue').classList.toggle('active', !el('queueDrawer').classList.contains('hidden'));
    renderQueue();
  });
  el('btnCloseQueue').addEventListener('click', () => {
    el('queueDrawer').classList.add('hidden');
    el('btnQueue').classList.remove('active');
  });
  el('btnLyrics').addEventListener('click', () => openNowPlaying('lyrics'));
  el('btnExpand').addEventListener('click', () => openNowPlaying('player'));
  el('btnMiniMode')?.addEventListener('click', async () => {
    await api.setMiniMode?.(!state.isMiniMode);
  });
  el('npTimeTotal')?.addEventListener('click', () => {
    state.showRemainingTime = !state.showRemainingTime;
  });
  document.addEventListener('click', () => closeContextMenu());
  el('playerTrackClick').addEventListener('click', () => openNowPlaying('player'));
  el('btnCloseNP').addEventListener('click', closeNowPlaying);
  el('npTabPlayer').addEventListener('click', () => openNowPlaying('player'));
  el('npTabLyrics').addEventListener('click', () => openNowPlaying('lyrics'));
  el('npToggleVideo')?.addEventListener('click', () => {
    state.showMusicVideo = !state.showMusicVideo;
    el('npToggleVideo')?.classList.toggle('active', state.showMusicVideo);
    if (!state.showMusicVideo) {
      el('npCanvasBg')?.classList.remove('visible');
    }
    syncVideoOverlayBounds();
    showToast(state.showMusicVideo ? 'Canvas de video activado' : 'Canvas de video desactivado');
  });
  window.addEventListener('resize', () => {
    if (document.body.classList.contains('np-open')) syncVideoOverlayBounds();
  });

  // Audio element events
  audio.addEventListener('play', () => { state.isPlaying = true; updatePlayButtons(); });
  audio.addEventListener('pause', () => { state.isPlaying = false; updatePlayButtons(); });
  audio.addEventListener('ended', playNext);
  audio.addEventListener('timeupdate', () => {
    const cur = audio.currentTime || 0;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (state.currentTrack?.durationSec || 0);
    if (!state.seeking) {
      const val = dur > 0 ? Math.min(1000, Math.round((cur / dur) * 1000)) : 0;
      el('seekSlider').value = String(val);
      el('npSeek').value = String(val);
      el('timeCurrent').textContent = formatTime(cur);
      el('npTimeCurrent').textContent = formatTime(cur);
    }
    el('timeTotal').textContent = formatTime(dur);
    el('npTimeTotal').textContent = formatTime(dur);
    syncLyrics(cur);
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      el('inlineSearchWrap')?.classList.remove('hidden');
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (e.key === 'Escape') {
      closeNowPlaying();
      closeContextMenu();
      el('modalBackdrop').classList.add('hidden');
      return;
    }
    if (isTyping) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
    else if (e.key === 'ArrowRight') {
      const dur = state.playerDuration || state.currentTrack?.durationSec || 0;
      state.playerTime = Math.min(dur, state.playerTime + 5);
      api.playerSeek?.(state.playerTime);
    }
    else if (e.key === 'ArrowLeft') {
      state.playerTime = Math.max(0, state.playerTime - 5);
      api.playerSeek?.(state.playerTime);
    }
    else if (e.key.toLowerCase() === 'l') { openNowPlaying('lyrics'); }
    else if (e.key.toLowerCase() === 'q') { el('btnQueue').click(); }
    else if (e.key.toLowerCase() === 'm') { el('btnMute').click(); }
  });
}

function updateAuthUI() {
  const dot = el('sidebarAuthDot');
  const label = el('sidebarAuthLabel');
  if (dot) dot.classList.toggle('connected', Boolean(state.auth?.loggedIn));
  if (label) label.textContent = state.auth?.loggedIn ? 'YouTube conectado' : 'Conectar YouTube';
}

function openAuthRequiredModal(track, reason) {
  const backdrop = el('modalBackdrop');
  const card = el('modalCard');
  if (!backdrop || !card) return;
  card.innerHTML = `
    <h3 style="margin:0 0 6px;font-size:18px;font-weight:700;">Inicia sesión en YouTube Music</h3>
    <p class="auth-modal-desc">
      YouTube bloqueó la reproducción sin cuenta${reason ? ` (${escapeHtml(reason)})` : ''}.
      Conecta tu cuenta para escuchar música sin interrupciones.
    </p>
    <p class="auth-modal-note">
      Se abrirá la ventana oficial de Google. Tus cookies se guardan solo localmente en tu PC.
    </p>
    <div class="auth-modal-actions">
      <button class="pill-btn" id="btnAuthModalCancel">Ahora no</button>
      <button class="pill-btn primary" id="btnAuthModalLogin">Iniciar sesión</button>
    </div>
  `;
  backdrop.classList.remove('hidden');
  el('btnAuthModalCancel')?.addEventListener('click', () => backdrop.classList.add('hidden'));
  el('btnAuthModalLogin')?.addEventListener('click', async () => {
    backdrop.classList.add('hidden');
    await handleYouTubeLogin(track);
  });
}

function openAuthPendingModal({ verificationUrl, userCode, copied }) {
  const backdrop = el('modalBackdrop');
  const card = el('modalCard');
  if (!backdrop || !card) return;
  card.innerHTML = `
    <h3 style="margin:0 0 6px;font-size:18px;font-weight:700;">Autoriza en tu navegador</h3>
    <p class="auth-modal-desc">
      Abrimos Google en tu navegador predeterminado${copied ? ' y ya copiamos tu código al portapapeles' : ''}. Solo pégalo (<kbd>Ctrl+V</kbd>) y acepta.
    </p>
    <div class="auth-code-box">
      <span class="auth-code-value">${escapeHtml(userCode || '---- ----')}</span>
      <button class="pill-btn" id="btnCopyAuthCode">Copiar</button>
    </div>
    <div class="auth-waiting-row">
      <div class="spinner"></div>
      <span>Esperando confirmación en el navegador...</span>
    </div>
    <div class="auth-modal-actions">
      <button class="pill-btn" id="btnOpenAuthUrl">Abrir navegador</button>
      <button class="pill-btn" id="btnCloseAuthPending">Ocultar</button>
    </div>
  `;
  backdrop.classList.remove('hidden');
  el('btnCopyAuthCode')?.addEventListener('click', () => {
    api.copyText?.(userCode);
    showToast('Código copiado al portapapeles');
  });
  el('btnOpenAuthUrl')?.addEventListener('click', () => {
    if (verificationUrl) api.openExternal(verificationUrl);
  });
  el('btnCloseAuthPending')?.addEventListener('click', () => backdrop.classList.add('hidden'));
}

async function handleYouTubeLogin(retryTrack = null) {
  try {
    showToast('Abriendo tu navegador para iniciar sesión...');
    const status = await api.loginYouTube();
    state.auth = status || { loggedIn: false, updatedAt: null };
    updateAuthUI();
    if (state.view === 'settings') renderSettings();
    if (state.auth.loggedIn) {
      el('modalBackdrop')?.classList.add('hidden');
      showToast('Sesión de YouTube Music conectada');
      if (retryTrack?.videoId) {
        await loadAndPlayTrack(retryTrack);
      }
    }
  } catch (err) {
    el('modalBackdrop')?.classList.add('hidden');
    showToast(`No se pudo iniciar sesión: ${String(err?.message || '').slice(0, 60)}`);
    console.error('Login error:', err);
  }
}

async function handleYouTubeLogout() {
  try {
    const status = await api.logoutYouTube();
    state.auth = status || { loggedIn: false, updatedAt: null };
    updateAuthUI();
    if (state.view === 'settings') renderSettings();
    showToast('Sesión de YouTube Music cerrada');
  } catch (err) {
    showToast('No se pudo cerrar la sesión');
    console.error('Logout error:', err);
  }
}

async function init() {
  try {
    const store = await api.getStore();
    state.likedTracks = store.likedTracks || [];
    state.playlists = store.playlists || [];
    state.history = store.history || [];
    state.settings = { ...state.settings, ...(store.settings || {}) };
  } catch {
    // Use defaults
  }
  try {
    state.auth = await api.getAuthStatus();
  } catch {
    state.auth = { loggedIn: false, updatedAt: null };
  }
  api.onAuthChanged?.((next) => {
    state.auth = next || { loggedIn: false, updatedAt: null };
    updateAuthUI();
    if (state.view === 'settings') renderSettings();
  });
  api.onAuthPending?.((payload) => {
    openAuthPendingModal(payload || {});
  });
  api.onMiniMode?.(({ mini }) => {
    state.isMiniMode = Boolean(mini);
    document.body.classList.toggle('mini-mode', state.isMiniMode);
    if (state.isMiniMode) closeNowPlaying();
  });
  api.onMediaAction?.(({ action }) => {
    if (action === 'playPause') togglePlayPause();
    else if (action === 'next') playNext();
    else if (action === 'prev') playPrev();
  });
  api.onCanvasFrame?.((dataUrl) => {
    if (!state.showMusicVideo || !document.body.classList.contains('np-open')) return;
    const canvasImg = el('npCanvasBg');
    if (!canvasImg) return;
    if (!dataUrl) {
      canvasImg.classList.remove('visible');
      return;
    }
    canvasImg.src = dataUrl;
    canvasImg.classList.add('visible');
  });
  api.onPlayerEvent?.((payload) => {
    if (!payload) return;
    if (payload.type === 'state') {
      if (payload.duration > 0) state.playerDuration = payload.duration;
      if (payload.state === 1) {
        state.isPlaying = true;
        updatePlayButtons();
      } else if (payload.state === 2) {
        state.isPlaying = false;
        updatePlayButtons();
      } else if (payload.state === 0) {
        playNext();
      }
      return;
    }
    if (payload.type === 'time') {
      const cur = Number(payload.currentTime || 0);
      const dur = Number(payload.duration || 0) || state.playerDuration || state.currentTrack?.durationSec || 0;
      state.playerTime = cur;
      if (dur > 0) state.playerDuration = dur;
      if (!state.seeking) {
        const val = dur > 0 ? Math.min(1000, Math.round((cur / dur) * 1000)) : 0;
        el('seekSlider').value = String(val);
        el('npSeek').value = String(val);
        el('timeCurrent').textContent = formatTime(cur);
        el('npTimeCurrent').textContent = formatTime(cur);
      }
      el('timeTotal').textContent = formatTime(dur);
      el('npTimeTotal').textContent = state.showRemainingTime && dur > 0
        ? `-${formatTime(Math.max(0, dur - cur))}`
        : formatTime(dur);
      syncLyrics(cur);
      return;
    }
    if (payload.type === 'error') {
      const code = payload.code;
      if (code === 101 || code === 150) {
        showToast('Este video no permite reproducción embebida. Probando siguiente...');
      } else {
        showToast(`Error de reproducción (código ${code})`);
      }
    }
  });
  el('btnSidebarAuth')?.addEventListener('click', () => {
    if (state.auth.loggedIn) navigate('settings');
    else handleYouTubeLogin(state.currentTrack);
  });
  applySettings();
  updateAuthUI();
  el('favCount').textContent = String(state.likedTracks.length);
  renderSidebarPlaylists();
  bindEvents();
  await navigate('home');
}

init();
