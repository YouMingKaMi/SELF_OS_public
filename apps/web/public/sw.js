const CACHE = "council-task-shell-v1";

// Leave the active build intact until all of its clients close.
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(
        PRECACHE.map((path) => new Request(path, { cache: "reload" })),
      );
      // A deployment can switch the HTML between downloading this worker and its
      // resources. Never activate a shell whose entry point is missing offline.
      const shell = await cache.match("/", { ignoreVary: true });
      if (!shell || !(await shell.text()).includes('src="' + ENTRY + '"')) {
        await caches.delete(CACHE);
        throw new Error("OFFLINE_BUILD_CHANGED");
      }
    })(),
  ),
);

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      const stale = (await caches.keys()).filter(
        (name) => name.startsWith("council-task-shell-") && name !== CACHE,
      );
      await Promise.all(stale.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    /^\/(?:v1|ai|\.well-known)(?:\/|$)/.test(url.pathname)
  )
    return;
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        let response;
        try {
          response = await fetch(request);
          if (response.status < 500) return response;
        } catch {
          /* The installed shell remains usable without the network. */
        }
        const cache = await caches.open(CACHE);
        return (
          (await cache.match("/", { ignoreVary: true })) ??
          response ??
          Response.error()
        );
      })(),
    );
  } else if (PRECACHE.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        return (
          (await cache.match(url.pathname, { ignoreVary: true })) ??
          fetch(request)
        );
      })(),
    );
  }
});
