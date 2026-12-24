import { act } from "react";

/** Operates @src/ui controls by role and accessible name, as assistive technology would. */

type ControlRole = "switch" | "slider" | "combobox" | "spinbutton";

export const queryControl = (role: ControlRole, name: string) =>
  document.querySelector<HTMLElement>(
    role === "spinbutton"
      ? `input[type="number"][aria-label="${name}"]`
      : `[role="${role}"][aria-label="${name}"]`,
  );

export const control = (role: ControlRole, name: string) => {
  const element = queryControl(role, name);
  if (!element) throw new Error(`No ${role} named "${name}"`);
  return element;
};

const press = (element: Element, key: string) =>
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

/** A choice's name, without its explanation. */
const optionName = (element: HTMLElement) =>
  document.getElementById(element.getAttribute("aria-labelledby") ?? "")?.textContent;

const openOptions = async (name: string) => {
  press(control("combobox", name), "Enter");
  await settle();
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
};

export const toggle = (name: string) => act(() => control("switch", name).click());

export const slide = (name: string, key: "ArrowLeft" | "ArrowRight" | "Home" | "End") =>
  press(control("slider", name), key);

export const choose = async (name: string, option: string) => {
  const match = (await openOptions(name)).find((element) => optionName(element) === option);
  if (!match) throw new Error(`No option "${option}" in "${name}"`);
  press(match, "Enter");
  await settle();
};

export const optionLabels = async (name: string) => {
  const options = await openOptions(name);
  const labels = options.map(optionName);
  press(options[0], "Escape");
  await settle();
  return labels;
};
