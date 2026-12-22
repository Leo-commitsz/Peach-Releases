// Peach — developed by Leo (Leo-commitsz) · https://github.com/Leo-commitsz
// Cleanup worker: replaces the legacy InnerTify service worker on innertify.cloud.
// It clears old caches, unregisters itself and refreshes open tabs once.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      await Promise.all(clients.map((client) => client.navigate(client.url).catch(() => {})));
    } catch {
      // Nothing else to clean.
    }
  }());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});
