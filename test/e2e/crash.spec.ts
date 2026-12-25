import { expect } from "@playwright/test";
import { openApp, test } from "./app";

test("a crash shows a message, and starting fresh drops what is in the link", async ({ page }) => {
  await page.addInitScript(() => {
    if (!window.location.hash) return;
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      if (query.includes("1500px")) throw new Error("Broken for a test");
      return real(query);
    };
  });
  await page.goto("/#!anything");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Something went wrong");
  await expect(alert.getByLabel("Error details")).toContainText("Broken for a test");
  await alert.getByRole("button", { name: "Start fresh" }).click();
  await expect(page.getByRole("img", { name: "Result", exact: true })).toBeVisible();
  // The app writes the filters it starts with there by itself.
  expect(new URL(page.url()).hash).not.toContain("anything");
});

test("says so when the app's files do not load", async ({ page }) => {
  await page.route(/\/assets\/index-.*\.js|\/src\/index\.tsx/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("could not load");
  await page.unrouteAll();
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("img", { name: "Result", exact: true })).toBeVisible();
});

test("the Share menu copies a link and offers the export", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Share" });
  await menu.getByRole("menuitem", { name: "Copy link to filters" }).click();
  await expect(page.getByRole("status").getByText("Link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^http/);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await menu.getByRole("menuitem", { name: "Export image or video" }).click();
  await expect(page.getByRole("dialog", { name: "Export" })).toBeVisible();
});
