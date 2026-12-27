import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebMCPStatus } from "@src/webmcp";
import { installDomStubs } from "../ui/domStubs";

const importState = vi.hoisted(() => vi.fn());
vi.mock("context/useFilter", () => ({
  useFilter: () => ({ state: {}, actions: { importState } }),
}));

import { AgentsDialog, CopyDialog, ImportDialog } from "components/Shell/dialogs";

let container: HTMLDivElement;
let root: Root;
const onClose = vi.fn();

beforeAll(installDomStubs);

beforeEach(() => {
  importState.mockReset();
  onClose.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(navigator, "clipboard");
});

const render = (node: ReactNode) => act(() => root.render(node));
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((element) => element.textContent === text)!;
const alert = () => document.querySelector('[role="alert"]')?.textContent;

describe("ImportDialog", () => {
  const type = (value: string) =>
    act(() => {
      const field = document.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        field,
        value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("imports pasted JSON, and stays open with the reason when that fails", () => {
    render(<ImportDialog onClose={onClose} />);
    expect(button("Import").disabled).toBe(true);

    type("{}");
    act(() => button("Import").click());
    expect(alert()).toContain("not a Ditherer project");
    type('{"v":2,"chain":[{"n":"No such filter"}]}');
    act(() => button("Import").click());
    expect(alert()).toContain("no filters that this version knows");
    expect(importState).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const project = '{"v":2,"chain":[{"n":"Invert"}]}';
    type(project);
    act(() => button("Import").click());
    expect(importState).toHaveBeenLastCalledWith(project);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("CopyDialog", () => {
  const copy = async (clipboard: unknown) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    render(<CopyDialog title="Project JSON" text="example" onClose={onClose} />);
    await act(async () => button("Copy").click());
  };

  it("confirms a copy", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await copy({ writeText });
    expect(writeText).toHaveBeenCalledWith("example");
    expect(button("Copied")).toBeDefined();
    expect(alert()).toBeUndefined();
  });

  it.each([
    ["is refused", { writeText: () => Promise.reject(new Error("denied")) }],
    ["is unavailable", undefined],
  ])("leaves the text selected when the clipboard %s", async (_, clipboard) => {
    await copy(clipboard);
    expect(button("Copied")).toBeUndefined();
    expect(alert()).toContain("blocked copying");
    const field = document.querySelector("textarea")!;
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe("example");
  });
});

describe("AgentsDialog", () => {
  const status = (phase: WebMCPStatus["phase"], registered: number, error?: string) =>
    ({ phase, api: "navigator", total: 12, registered, error }) as unknown as WebMCPStatus;

  it.each([
    [status("unsupported", 0), "does not support it"],
    [status("registering", 0), "Starting"],
    [status("ready", 12), "12 tools are ready"],
    [status("partial", 7, "one was refused"), "7 of 12 tools are ready. one was refused"],
    [status("off", 0), "WebMCP is off"],
    [status("error", 0, "all were refused"), "0 of 12 tools are ready. all were refused"],
  ])("explains %o", (value, text) => {
    render(<AgentsDialog status={value} onClose={onClose} />);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(text);
  });
});
