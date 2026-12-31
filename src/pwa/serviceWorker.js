/**
 * Keeps the app on the device, so that it opens without a network. The build puts this at
 * `sw.js` with the list of its files (`scripts/service-worker-plugin.mjs`).
 */
const VERSION = "__VERSION__";
const FILES = __FILES__;
const APP = `ditherer-app-${VERSION}`;
/** Example pictures and videos, and languages, once they were opened. */
const MEDIA = "ditherer-media";
/** What another app shared, until the page has read it. */
const SHARED = "ditherer-shared";
/** A connection this slow counts as none. */
const PATIENCE_MS = 4000;

const root = new URL("./", self.location.href);
const page = new URL("index.html", root).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP).then((cache) =>
      cache.addAll(
        // Those with a hash in their name never change. The others are fetched anew, and not
        // compared: the browser may have only a part of the video, which cannot be kept.
        FILES.map(
          (file) =>
            new Request(new URL(file, root), {
              cache: file.startsWith("assets/") ? "default" : "reload",
            }),
        ),
      ),
    ),
  );
});

// It takes over once every page of the last version is closed, so a page never loses files that
// it has yet to load.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("ditherer-app-") && name !== APP)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

const modified = (response) => Date.parse(response.headers.get("Last-Modified") ?? "");

/** The newest page there is, or the one that is kept. */
const openPage = async (request) => {
  const kept = await caches.match(page, { cacheName: APP });
  if (!kept) return fetch(request);
  let timer;
  try {
    const fetched = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timer = setTimeout(reject, PATIENCE_MS, new Error("slow"));
      }),
    ]);
    // The HTTP cache may still have an older home page or example link
    // after this worker installed index.html. Missing dates favor the fetch.
    return modified(fetched) < modified(kept) ? kept : fetched;
  } catch {
    return kept;
  } finally {
    clearTimeout(timer);
  }
};

/** Players ask for parts of a video, which a kept answer does not have. */
const partOf = async (request, response) => {
  const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!asked || !response.ok) return response;
  const whole = await response.blob();
  const start = Number(asked[1]);
  const end = Math.min(whole.size - 1, asked[2] ? Number(asked[2]) : whole.size - 1);
  if (start > end) return new Response(null, { status: 416 });
  return new Response(whole.slice(start, end + 1, whole.type), {
    status: 206,
    headers: {
      "Content-Type": response.headers.get("Content-Type") ?? "",
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${whole.size}`,
      "Accept-Ranges": "bytes",
    },
  });
};

const openFile = async (event, isMedia) => {
  const { request } = event;
  const kept = await caches.match(request.url);
  if (kept) return partOf(request, kept);
  if (!isMedia) return fetch(request);
  const response = await fetch(request);
  if (response.ok) {
    // Before the page reads it. A part of a video is no use, so that is fetched whole.
    const copy =
      response.status === 200
        ? Promise.resolve(response.clone())
        : fetch(request.url, { cache: "reload" });
    event.waitUntil(
      Promise.all([caches.open(MEDIA), copy])
        .then(async ([cache, whole]) => {
          if (whole.status !== 200) return;
          await cache.put(request.url, whole);
          await dropOlder(cache, request.url);
        })
        // A full disk only means that it is not kept.
        .catch(() => {}),
    );
  }
  return response;
};

/** Only the language in use is kept. An older version of the same file goes. */
const dropOlder = async (cache, url) => {
  if (!url.includes("/locales/")) return;
  const nameOf = (address) => address.replace(/-.{8}\.js$/, "");
  for (const { url: old } of await cache.keys())
    if (old !== url && nameOf(old) === nameOf(url)) await cache.delete(old);
};

// The first page loads its language before there is a worker, and names those files here.
self.addEventListener("message", (event) => {
  const urls = (event.data?.keep ?? []).filter((url) => url.startsWith(`${root.href}locales/`));
  event.waitUntil(
    caches
      .open(MEDIA)
      .then((cache) =>
        Promise.all(
          urls.map(async (url) => {
            if (await cache.match(url)) return;
            await cache.add(url);
            await dropOlder(cache, url);
          }),
        ),
      )
      .catch(() => {}),
  );
});

/** Keeps a shared file for the page, which then opens it. */
const takeShared = async (request) => {
  const file = (await request.formData()).get("file");
  if (file instanceof File)
    await (
      await caches.open(SHARED)
    ).put(
      new URL("shared", root),
      new Response(file, {
        headers: { "Content-Type": file.type, "X-Name": encodeURIComponent(file.name) },
      }),
    );
  return Response.redirect(root.href, 303);
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  const file = url.pathname.slice(root.pathname.length);
  if (request.method === "POST" && file === "share") {
    event.respondWith(takeShared(request));
    return;
  }
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    // Other pages of the site, such as the documentation, are not the app.
    if (file === "" || file === "index.html") event.respondWith(openPage(request));
    return;
  }
  const isMedia = file.startsWith("test-assets/") || file.startsWith("locales/");
  if (isMedia || FILES.includes(decodeURIComponent(file) + url.search))
    event.respondWith(openFile(event, isMedia));
});
