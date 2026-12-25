// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = readFileSync("src/pwa/serviceWorker.js", "utf8");

/** Runs the install step with files, and gives what it asks the cache to add. */
const install = async (files: string[]) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const added: Request[] = [];
  const caches = {
    open: async () => ({ addAll: async (requests: Request[]) => void added.push(...requests) }),
  };
  const self = {
    location: { href: "https://example.com/ditherer/sw.js" },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
  };
  const code = source.replace("__VERSION__", "1").replace("__FILES__", JSON.stringify(files));
  new Function("self", "caches", code)(self, caches);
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
