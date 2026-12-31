// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = readFileSync("src/pwa/serviceWorker.js", "utf8");

const worker = (files: string[], caches: object, request = fetch) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const self = {
    location: { href: "https://example.com/ditherer/sw.js" },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
  };
  const code = source.replace("__VERSION__", "1").replace("__FILES__", JSON.stringify(files));
  new Function("self", "caches", "fetch", code)(self, caches, request);
  return listeners;
};

/** Runs the install step with files, and gives what it asks the cache to add. */
const install = async (files: string[]) => {
  const added: Request[] = [];
  const listeners = worker(files, {
    open: async () => ({ addAll: async (requests: Request[]) => void added.push(...requests) }),
  });
  let done: Promise<unknown> = Promise.resolve();
  listeners.get("install")!({ waitUntil: (work: Promise<unknown>) => (done = work) });
  await done;
  return added;
};

it("never takes files without a hash from the browser's cache, which may have a part of a video", async () => {
  // A player stops loading early. Going on with that part gives a 206, and one such answer
  // stops the whole install.
  const requests = await install(["assets/index-abc.js", "test-assets/video/akiyo.mp4"]);
  expect(requests.map(({ url, cache }) => [url, cache])).toEqual([
    ["https://example.com/ditherer/assets/index-abc.js", "default"],
    ["https://example.com/ditherer/test-assets/video/akiyo.mp4", "reload"],
  ]);
});

const earlier = "Wed, 30 Dec 2026 12:20:00 GMT";
const later = "Wed, 30 Dec 2026 12:28:00 GMT";

it.each([
  ["", later, earlier, "installed"],
  ["?testMedia=image%3Apepper.png", later, earlier, "installed"],
  ["index.html", earlier, later, "fetched"],
  ["", later, undefined, "fetched"],
  ["", undefined, later, "fetched"],
])(
  "opens /%s with the installed page dated %s and the fetched page dated %s",
  async (path, installed, fetched, expected) => {
    const page = (body: string, date?: string) =>
      new Response(body, { headers: date ? { "Last-Modified": date } : {} });
    const listeners = worker(
      ["index.html"],
      { match: async () => page("installed", installed) },
      async () => page("fetched", fetched),
    );
    let response: Promise<Response> | undefined;
    listeners.get("fetch")!({
      request: { method: "GET", mode: "navigate", url: "https://example.com/ditherer/" + path },
      respondWith: (work: Promise<Response>) => (response = work),
    });
    expect(await (await response)?.text()).toBe(expected);
  },
);

it("keeps the language in use, and drops the older version of the same file", async () => {
  const kept = new Map([
    ["https://example.com/ditherer/locales/de-OLD_-abc.js", new Response("old")],
    ["https://example.com/ditherer/locales/de.catalog-OLD_-abc.js", new Response("other part")],
    ["https://example.com/ditherer/test-assets/image/a.png", new Response("picture")],
  ]);
  const cache = {
    keys: async () => [...kept.keys()].map((url) => ({ url })),
    put: async (url: string, response: Response) => void kept.set(url, response),
    delete: async (url: string) => kept.delete(url),
  };
  const listeners = worker(
    ["index.html"],
    { match: async () => undefined, open: async () => cache },
    async () => new Response("new"),
  );
  let work: Promise<unknown> = Promise.resolve();
  let response: Promise<Response> | undefined;
  listeners.get("fetch")!({
    request: new Request("https://example.com/ditherer/locales/de-NEWabc12.js"),
    respondWith: (made: Promise<Response>) => (response = made),
    waitUntil: (made: Promise<unknown>) => (work = made),
  });
  expect(await (await response!).text()).toBe("new");
  await work;
  expect([...kept.keys()].map((url) => url.split("ditherer/")[1]).sort()).toEqual([
    "locales/de-NEWabc12.js",
    "locales/de.catalog-OLD_-abc.js",
    "test-assets/image/a.png",
  ]);
});
