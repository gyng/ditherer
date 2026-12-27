import { act, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Button, Dialog, Field, Menu, MenuItem, MenuSub, Select, Tabs } from "@src/ui";
import { installDomStubs } from "./domStubs";

beforeAll(installDomStubs);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (node: ReactNode) => act(() => root.render(node));
const press = (element: Element, key: string) =>
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const byRole = (role: string, text = "") =>
  [...document.querySelectorAll(`[role="${role}"]`)].find((element) =>
    element.textContent?.includes(text),
  )!;

it("keeps a draft mounted but hidden when switching persistent tabs", () => {
  const tabs = (value: string) => (
    <Tabs
      keepMounted
      value={value}
      label="Live"
      onChange={vi.fn()}
      tabs={[
        { value: "play", label: "Play", content: "Playing" },
        { value: "media", label: "Media", content: <input aria-label="Draft" /> },
      ]}
    />
  );
  render(tabs("media"));
  const draft = container.querySelector("input")!;
  draft.value = "Still editing";
  render(tabs("play"));
  expect(draft.isConnected).toBe(true);
  expect(draft.closest("[hidden]")).not.toBeNull();
  expect(container.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);
  render(tabs("media"));
  expect(container.querySelector("input")!.value).toBe("Still editing");
  expect(draft.closest("[hidden]")).toBeNull();
});

describe("Select", () => {
  const options = [
    { value: "", label: "None" },
    { label: "Group", options: [{ value: "a", label: "Alpha" }] },
  ];

  it("shows and returns an empty value like any other", async () => {
    const onChange = vi.fn();
    render(<Select label="Mode" value="" onChange={onChange} options={options} />);
    expect(byRole("combobox").textContent).toBe("None");

    render(<Select label="Mode" value="a" onChange={onChange} options={options} />);
    press(byRole("combobox"), "Enter");
    await settle();
    press(byRole("option", "None"), "Enter");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("shows a value that is not among the options", () => {
    render(<Select label="Mode" value="legacy" onChange={vi.fn()} options={options} />);
    expect(byRole("combobox").textContent).toBe("legacy");
  });
});

describe("Dialog", () => {
  it("closes on Escape only when dismissible", () => {
    const onClose = vi.fn();
    const dialog = (dismissible: boolean) => (
      <Dialog title="Export" onClose={onClose} dismissible={dismissible}>
        body
      </Dialog>
    );
    render(dialog(false));
    press(document.body, "Escape");
    expect(onClose).not.toHaveBeenCalled();

    render(dialog(true));
    press(document.body, "Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("focuses the requested control, and Escape closes only the top dialog", async () => {
    const closeParent = vi.fn();
    const closeChild = vi.fn();
    const Child = () => {
      const preferred = useRef<HTMLButtonElement>(null);
      return (
        <Dialog title="Child" onClose={closeChild} initialFocusRef={preferred}>
          <button type="button">first</button>
          <button type="button" ref={preferred}>
            preferred
          </button>
        </Dialog>
      );
    };
    render(
      <Dialog title="Parent" onClose={closeParent}>
        <Child />
      </Dialog>,
    );
    await settle();
    expect(document.activeElement?.textContent).toBe("preferred");
    press(document.activeElement!, "Escape");
    expect(closeChild).toHaveBeenCalledOnce();
    expect(closeParent).not.toHaveBeenCalled();
  });

  it("returns focus to the menu that opened it", async () => {
    const Harness = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Menu label="Actions" trigger={<Button>More</Button>}>
            <MenuItem onSelect={() => setOpen(true)}>Rename</MenuItem>
          </Menu>
          {open ? (
            <Dialog title="Rename" onClose={() => setOpen(false)}>
              body
            </Dialog>
          ) : null}
        </>
      );
    };
    render(<Harness />);
    const trigger = container.querySelector("button")!;
    press(trigger, "Enter");
    await settle();
    press(byRole("menuitem"), "Enter");
    await settle();
    expect(byRole("dialog").contains(document.activeElement)).toBe(true);

    press(document.activeElement!, "Escape");
    await settle();
    expect(byRole("dialog")).toBeUndefined();
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves the page usable only when docked on a wide screen", async () => {
    const onClose = vi.fn();
    const docked = (
      <Dialog title="Audio" onClose={onClose} docked>
        body
      </Dialog>
    );
    render(docked);
    expect(byRole("dialog").getAttribute("aria-modal")).toBe("true");
    act(() => root.unmount());

    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    root = createRoot(container);
    render(docked);
    await settle();
    expect(byRole("dialog").hasAttribute("aria-modal")).toBe(false);
    act(() => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    press(document.body, "Escape");
    expect(onClose).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});

describe("Field", () => {
  it("waits for mouse movement when the label moves under a stationary pointer", () => {
    vi.useFakeTimers();
    try {
      render(
        <Field label="Amount" hint="How much.">
          <input aria-label="Amount" />
        </Field>,
      );
      const label = container.querySelector("button")!;
      const pointer = (type: string, screenX: number) =>
        act(() => {
          label.dispatchEvent(
            new PointerEvent(type, { bubbles: true, pointerType: "mouse", screenX, screenY: 80 }),
          );
        });
      pointer("pointerover", 100);
      pointer("pointermove", 100);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(byRole("dialog")).toBeUndefined();

      pointer("pointermove", 101);
      expect(byRole("dialog")).toBeUndefined();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(byRole("dialog").textContent).toContain("How much.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers the hint and reset from its label", () => {
    const onReset = vi.fn();
    render(
      <Field label="Amount" hint="How much." onReset={onReset}>
        <input aria-label="Amount" />
      </Field>,
    );
    act(() => container.querySelector("button")!.click());
    expect(byRole("dialog").textContent).toContain("How much.");
    act(() => byRole("dialog").querySelector("button")!.click());
    expect(onReset).toHaveBeenCalledOnce();
    expect(byRole("dialog")).toBeUndefined();
  });

  it("moves focus to the control when reset leaves nothing to open", () => {
    const Amount = () => {
      const [changed, setChanged] = useState(true);
      return (
        <Field label="Amount" onReset={changed ? () => setChanged(false) : undefined}>
          <input aria-label="Amount" />
        </Field>
      );
    };
    render(<Amount />);
    act(() => container.querySelector("button")!.click());
    act(() => byRole("dialog").querySelector("button")!.click());
    expect(container.querySelector("button")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector("input"));
  });
});

const openPreview = async () => {
  const select = vi.fn();
  render(
    <Menu trigger={<Button>More</Button>} label="Actions">
      <MenuSub label="Preview">
        <MenuItem onSelect={select}>Pin preview</MenuItem>
      </MenuSub>
      <MenuItem onSelect={vi.fn()}>Other</MenuItem>
    </Menu>,
  );
  const more = container.querySelector("button")!;
  act(() => {
    more.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }),
    );
  });
  await settle();
  const trigger = byRole("menuitem", "Preview") as HTMLElement;
  act(() => trigger.click());
  await settle();
  const pin = byRole("menuitem", "Pin preview") as HTMLElement;
  // The actions menu is against the right edge, so this popup opens to its left.
  const submenu = pin.closest('[role="menu"]') as HTMLElement;
  submenu.dataset.side = "left";
  submenu.getBoundingClientRect = () => new DOMRect(10, 25, 180, 80);
  return { trigger, pin, select };
};

it("keeps a submenu open when the pointer goes directly from the trigger to its first item", async () => {
  const { trigger, pin, select } = await openPreview();
  // A single pointer update lands inside the portalled submenu, without
  // any intermediate pointermove on the parent menu to establish direction.
  act(() => {
    trigger.dispatchEvent(
      new PointerEvent("pointerout", {
        bubbles: true,
        pointerType: "mouse",
        relatedTarget: pin,
        clientX: 100,
        clientY: 50,
      }),
    );
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(pin.isConnected).toBe(true);
  act(() => pin.click());
  expect(select).toHaveBeenCalledOnce();
});

it("keeps Preview open when the first movement lands in the gap before the left popup", async () => {
  const { trigger, pin, select } = await openPreview();
  const parent = trigger.closest('[role="menu"]')!;
  expect(document.activeElement).toBe(trigger);
  // Between the popup's right edge (190) and the parent (194). No
  // earlier horizontal movement established travel towards the left.
  act(() => {
    trigger.dispatchEvent(
      new PointerEvent("pointerout", {
        bubbles: true,
        pointerType: "mouse",
        relatedTarget: document.body,
        clientX: 192,
        clientY: 42,
      }),
    );
  });
  expect(document.activeElement).toBe(parent);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(pin.isConnected).toBe(true);
  act(() => pin.click());
  expect(select).toHaveBeenCalledOnce();
});

it("keeps Preview when the parent takes focus but dismisses it on a sibling", async () => {
  const { trigger, pin } = await openPreview();
  const parent = trigger.closest<HTMLElement>('[role="menu"]')!;
  act(() => parent.focus());
  expect(pin.isConnected).toBe(true);
  act(() => (byRole("menuitem", "Other") as HTMLElement).focus());
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(pin.isConnected).toBe(false);
});
