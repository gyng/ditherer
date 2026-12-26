// @vitest-environment node
import { expect, it, vi } from "vitest";
import { writeLocalFile } from "utils/localFiles";

it.each([false, true])(
  "checks the linked file before replacing it (changed during write %s)",
  async (changed) => {
    let lastModified = 1;
    const stream = {
      write: async () => {
        if (changed) lastModified = 2;
      },
      abort: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const file = {
      getFile: async () => ({ lastModified }),
      createWritable: async () => stream,
    } as unknown as FileSystemFileHandle;
    const saved = await writeLocalFile(file, new Blob(["drawing"]), lastModified);
    expect(stream.close).toHaveBeenCalledTimes(changed ? 0 : 1);
    expect(stream.abort).toHaveBeenCalledTimes(changed ? 1 : 0);
    expect(saved).toBe(!changed);
  },
);
