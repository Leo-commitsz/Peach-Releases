/* Peach landing — developed by Leo (Leo-commitsz) · https://github.com/Leo-commitsz */
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Backend discovery: the manifest can move API traffic to another port without a new app build. */
  const backendConfigPromise = fetch("backend.json", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);

  const backendBases = async (preferred) => {
    const config = await backendConfigPromise;
    const candidates = [];
    if (config && typeof config === "object") {
      if (typeof config.apiBase === "string") candidates.push(config.apiBase);
      if (Array.isArray(config.apiBases)) candidates.push(...config.apiBases);
    }
    if (preferred) candidates.push(preferred);
    candidates.push("https://api.innertify.cloud:25506", "http://api.innertify.cloud:25506");
    return [...new Set(candidates
      .filter((base) => typeof base === "string" && /^https?:\/\//.test(base.trim()))
      .map((base) => base.trim().replace(/\/+$/, "")))];
  };

  const loadBackendJson = async (path, preferred) => {
    for (const base of await backendBases(preferred)) {
      try {
        const response = await fetch(`${base}${path}`, {
          headers: { Accept: "application/json" },
          cache: "no-store"
        });
        if (!response.ok) continue;
        return await response.json();
      } catch (error) {
        // Try the next advertised port.
      }
    }
    throw new Error("backend unavailable");
  };

  /* Staggered section reveals */
  const reveals = Array.from(document.querySelectorAll(".reveal"));
  if (reduced || !("IntersectionObserver" in window)) {
    reveals.forEach((el) => el.classList.add("visible"));
  } else {
    const groups = new Map();
    reveals.forEach((el) => {
      const parent = el.parentElement || document.body;
      const index = groups.get(parent) || 0;
      el.style.transitionDelay = `${Math.min(index, 5) * 55}ms`;
      groups.set(parent, index + 1);
    });
    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("visible");
          revealObserver.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -5% 0px" }
    );
    reveals.forEach((el) => revealObserver.observe(el));
  }

  /* Pointer tilt for the hero phone */
  const tilt = document.querySelector("[data-tilt]");
  if (tilt && !reduced && window.matchMedia("(pointer: fine)").matches) {
    let frame = null;
    let tx = 0;
    let ty = 0;
    tilt.addEventListener("pointermove", (event) => {
      const rect = tilt.getBoundingClientRect();
      tx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      ty = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        tilt.style.setProperty("--tilt-x", `${(tx * 5).toFixed(2)}deg`);
        tilt.style.setProperty("--tilt-y", `${(-ty * 4).toFixed(2)}deg`);
      });
    });
    tilt.addEventListener("pointerleave", () => {
      if (frame) cancelAnimationFrame(frame);
      frame = null;
      tilt.style.setProperty("--tilt-x", "0deg");
      tilt.style.setProperty("--tilt-y", "0deg");
    });
  }

  /* Artist photos: dedicated API with local JSON fallback */
  const artistStrip = document.querySelector(".artist-strip");
  const artistMarquee = document.getElementById("artistMarquee");
  if (artistStrip && artistMarquee) {
    const local = ["127.0.0.1", "localhost", "::1"].includes(location.hostname);
    const loadArtists = (url) => fetch(url, { headers: { Accept: "application/json" } })
      .then((response) => {
        if (!response.ok) throw new Error(`artist api ${response.status}`);
        return response.json();
      });
    (window.PEACH_ARTISTS_API
      ? loadArtists(window.PEACH_ARTISTS_API)
      : local
        ? loadArtists("http://127.0.0.1:8788/api/artists")
        : loadBackendJson("/api/peach/artists"))
      .catch(() => loadArtists("assets/artists.json"))
      .then((data) => {
        const artists = (Array.isArray(data && data.artists) ? data.artists : [])
          .filter((artist) => artist && typeof artist.name === "string" && typeof artist.image === "string");
        if (!artists.length) throw new Error("empty artist list");

        const preloadArtist = (url) => new Promise((resolve) => {
          let attempt = 0;
          const load = () => {
            const loader = new Image();
            loader.referrerPolicy = "no-referrer";
            loader.onload = () => resolve(url);
            loader.onerror = () => {
              attempt += 1;
              if (attempt < 3) {
                setTimeout(load, 280 * attempt);
                return;
              }
              resolve(url);
            };
            loader.src = url;
          };
          load();
        });

        const queue = artists.slice();
        const workers = Array.from({ length: 4 }, async () => {
          while (queue.length) {
            const artist = queue.shift();
            await preloadArtist(artist.image);
          }
        });

        Promise.all(workers).then(() => {
          const fragment = document.createDocumentFragment();
          for (let copy = 0; copy < 3; copy += 1) {
            const set = document.createElement("div");
            set.className = "artist-set";
            if (copy > 0) set.setAttribute("aria-hidden", "true");
            artists.forEach((artist) => {
              const item = document.createElement("span");
              item.className = "artist-item";
              item.title = artist.name;
              item.setAttribute("role", "listitem");
              const img = document.createElement("img");
              img.src = artist.image;
              img.alt = copy === 0 ? artist.name : "";
              img.width = 64;
              img.height = 64;
              img.decoding = "async";
              img.referrerPolicy = "no-referrer";
              item.appendChild(img);
              set.appendChild(item);
            });
            fragment.appendChild(set);
          }
          artistMarquee.replaceChildren(fragment);
        });
      })
      .catch(() => {
        artistStrip.classList.add("is-empty");
      });
  }

  /* Download counter */
  const downloadCounter = document.getElementById("downloadCounter");
  const downloadCount = document.getElementById("downloadCount");
  const downloadCountLabel = document.getElementById("downloadCountLabel");
  const downloadLink = document.getElementById("downloadApk");
  const preferredDownloadApi = ((downloadCounter && downloadCounter.dataset.api) || window.PEACH_API_BASE || "").replace(/\/+$/, "");
  let downloadCountRequest = null;

  const renderDownloadCount = (value) => {
    const count = Number(value);
    if (!Number.isInteger(count) || count < 0) return false;
    downloadCount.textContent = new Intl.NumberFormat("es-ES").format(count);
    downloadCountLabel.textContent = count === 1 ? "descarga" : "descargas";
    downloadCounter.dataset.count = String(count);
    downloadCounter.classList.remove("is-unavailable");
    return true;
  };

  const loadDownloadCount = () => {
    if (!downloadCounter || !downloadCount || !downloadCountLabel) return Promise.resolve();
    if (downloadCountRequest) return downloadCountRequest;
    downloadCountRequest = loadBackendJson("/api/peach/downloads", preferredDownloadApi)
      .then((data) => {
        if (!data || typeof data.count !== "number" || !Number.isFinite(data.count) || data.count < 0) {
          throw new Error("invalid download count");
        }
        renderDownloadCount(data.count);
      })
      .catch(() => {
        if (!downloadCounter.dataset.count) {
          downloadCounter.classList.add("is-unavailable");
          downloadCount.textContent = "—";
          downloadCountLabel.textContent = "contador no disponible";
        }
      })
      .finally(() => { downloadCountRequest = null; });
    return downloadCountRequest;
  };

  if (downloadCounter && downloadCount && downloadCountLabel) {
    loadDownloadCount();
    window.addEventListener("focus", loadDownloadCount);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") loadDownloadCount();
    });
  }

  /* Keep the visible version metadata in sync with the published update feed. */
  const hydrateReleaseMetadata = async () => {
    try {
      const response = await fetch("latest.json", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      const version = typeof data.versionName === "string" ? data.versionName.trim() : "";
      if (!version) return;
      const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element && value) element.textContent = value;
      };
      const sizeMB = Number(data.size) > 0 ? (Number(data.size) / 1048576).toFixed(1).replace(".", ",") : "";
      setText("heroReleaseVersion", version);
      setText("heroVersion", version);
      setText("releaseTitle", `Peach ${version}`);
      if (typeof data.publishedAt === "string" && data.publishedAt) {
        const parsedDate = new Date(`${data.publishedAt}T12:00:00Z`);
        if (!Number.isNaN(parsedDate.getTime())) {
          setText("releaseDate", new Intl.DateTimeFormat("es-ES", {
            day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
          }).format(parsedDate));
        }
      }
      const meta = [
        data.versionCode ? `versionCode ${data.versionCode}` : "",
        sizeMB ? `${sizeMB} MB` : "",
        "APK firmado"
      ].filter(Boolean).join(" · ");
      setText("releaseMeta", meta);
      setText("downloadMeta", `v${version} · Android 12 o superior${sizeMB ? ` · ${sizeMB} MB` : ""} · APK firmado`);
      const notes = String(data.notes || "").split(/\r?\n/)
        .map((line) => line.replace(/^[•\-]\s*/, "").trim())
        .filter(Boolean);
      const noteBody = notes.find((line) => !/^peach\s+\S+/i.test(line));
      if (noteBody) setText("releaseNoteBody", noteBody);
    } catch (error) {
      // Keep the server-rendered defaults when latest.json is unavailable.
    }
  };
  hydrateReleaseMetadata();

  if (downloadLink) {
    downloadLink.addEventListener("click", async (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (downloadLink.dataset.preparing === "1") return;
      downloadLink.dataset.preparing = "1";
      downloadLink.setAttribute("aria-busy", "true");
      try {
        const bases = await backendBases(preferredDownloadApi);
        let payload = null;
        for (const base of bases) {
          try {
            const response = await fetch(`${base}/api/peach/downloads/token`, {
              method: "POST",
              mode: "cors",
              credentials: "omit",
              headers: { Accept: "application/json" }
            });
            if (!response.ok) continue;
            payload = await response.json();
            break;
          } catch (error) {
            // Try the next advertised port.
          }
        }
        if (!payload) throw new Error("missing download token response");
        if (!payload || typeof payload.url !== "string" || !payload.url) throw new Error("missing download url");
        [2500, 6000, 12000, 25000, 45000].forEach((delay) => setTimeout(loadDownloadCount, delay));
        window.location.assign(payload.url);
      } catch (error) {
        window.location.assign(downloadLink.getAttribute("href") || "Peach.apk");
      } finally {
        setTimeout(() => {
          delete downloadLink.dataset.preparing;
          downloadLink.removeAttribute("aria-busy");
        }, 2500);
      }
    });
  }
})();
