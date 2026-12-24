import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useSavedPreview } from "components/SaveAs/hooks/useSavedPreview";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.unstubAllGlobals());

it("shows the newest picture, and none that comes after something else was shown", async () => {
  vi.stubGlobal("createImageBitmap", async (blob: { name: string }) => ({
    name: blob.name,
    close: vi.fn(),
  }));
  const shown: string[] = [];
  let preview!: ReturnType<typeof useSavedPreview>;
  const Host = () => {
    preview = useSavedPreview((picture) =>
      shown.push((picture as unknown as { name: string }).name),
    );
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Host />));

  const encodes: (() => void)[] = [];
  const picture = (name: string) =>
    ({
      toBlob: (done: (blob: unknown) => void) => encodes.push(() => done({ name })),
    }) as unknown as HTMLCanvasElement;
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  for (const name of ["first", "skipped", "newest"])
    void preview.showSaved(picture(name), "image/jpeg", 0.5);
  encodes.shift()!();
  await settle();
  encodes.shift()!();
  await settle();
  expect(shown).toEqual(["first", "newest"]);

  void preview.showSaved(picture("late"), "image/jpeg", 0.5);
  preview.dropSaved();
  encodes.shift()!();
  await settle();
  expect(shown).toEqual(["first", "newest"]);
  act(() => root.unmount());
});
