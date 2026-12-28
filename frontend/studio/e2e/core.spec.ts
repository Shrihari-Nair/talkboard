import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const design = (page: Page) => page.evaluate(() => fetch(`/api/studio/documents/${new URLSearchParams(location.search).get("d")}`).then((r) => r.json())).then((d) => d.doc);
const node = (page: Page, id: string) => page.locator(`[data-id="${id}"]`);

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

test.beforeEach(({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
});

test("the home page leads to all three boards", async ({ page }) => {
  for (const [name, address, sign] of [["A diagram", "/canvas", "#app, body"], ["A screen", "/ui", ".start"], ["A poster", "/poster", ".start"]]) {
    await page.goto("/");
    await page.getByRole("link", { name }).click();
    await expect(page).toHaveURL(address);
    await expect(page.locator(sign).first()).toBeVisible();
  }
});

test("a screen without a model: create, edit, move, undo, lint, export, reload", async ({ page }) => {
  await page.goto("/ui");
  await expect(page.locator(".start input")).toBeDisabled();
  await page.getByRole("button", { name: "Empty screen" }).click();
  await page.getByRole("tab", { name: "Add" }).click();
  for (const name of ["Text", "TextField", "Button"]) await page.locator(".parts").getByRole("button", { name, exact: true }).click();
  await expect(page.locator("#phone [data-id]")).toHaveCount(4);
  const [text, field, button] = (await design(page)).nodes.root.children;

  await node(page, text).evaluate((e) => e.getBoundingClientRect()).then((r) => page.mouse.click(r.x + 12, r.y + 8));
  await page.locator(".panel textarea").fill("Welcome back");
  await expect(node(page, text)).toHaveText("Welcome back");

  const [b, t] = [(await node(page, button).boundingBox())!, (await node(page, text).boundingBox())!];
  await drag(page, { x: b.x + 30, y: b.y + 20 }, { x: t.x + 60, y: t.y + 2 });
  await expect(page.locator("#phone [data-id]").nth(1)).toHaveAttribute("data-id", button);

  await page.waitForTimeout(80); // dnd-kit swallows a click in the first 50 ms after a drag
  await node(page, text).evaluate((e) => e.getBoundingClientRect()).then((r) => page.mouse.click(r.x + 12, r.y + 8));
  await page.getByRole("button", { name: "surface" }).first().click();
  await expect(page.locator(".issue.error")).toBeVisible();
  await page.locator(".issue.error .fix").click();
  await expect(page.locator(".issue.error")).toHaveCount(0);

  const after = (await design(page)).nodes;
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await design(page)).nodes[text].props.color).toBeUndefined();
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(async () => (await design(page)).nodes).toEqual(after);

  await page.reload();
  await expect(node(page, text)).toHaveText("Welcome back");
  await expect(node(page, field)).toBeAttached();
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.locator("pre")).toContainText('text="Welcome back"');
});

test("a poster without a model: layers, photo, drawing by hand, PNG", async ({ page }) => {
  await page.goto("/poster");
  await page.getByRole("button", { name: "Saturday market" }).first().click();
  const sheet = (await page.getByTestId("sheet").boundingBox())!;
  const cell = (x: number, y: number) => ({ x: sheet.x + (sheet.width * x) / 24, y: sheet.y + (sheet.height * y) / 24 });

  await page.getByRole("tab", { name: "Layers" }).click();
  await page.getByRole("button", { name: /Badge/ }).click();
  const badge = (await design(page)).nodes.when.props;
  await drag(page, cell(18, 20), cell(16, 18));
  await expect.poll(async () => (await design(page)).nodes.when.props).toMatchObject({ x: badge.x - 2, y: badge.y - 2 });

  await page.getByRole("tab", { name: "Add" }).click();
  await page.getByRole("button", { name: "Draw in accent" }).click();
  await drag(page, cell(3, 12), cell(8, 16));
  const newest = async () => {
    const { nodes } = await design(page);
    return nodes[nodes.root.children.at(-1)].component;
  };
  await expect.poll(newest).toBe("Drawing");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Photo", exact: true }).click();
  await page.locator('.panel input[type="file"]').setInputFiles("e2e/photo.png");
  await expect(page.locator(".art image")).toBeAttached();

  await page.getByRole("button", { name: "Export" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator(".ways button").first().click()]);
  await file.saveAs("test-results/poster.png");
  const png = readFileSync("test-results/poster.png");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1000, 1414]);
});
