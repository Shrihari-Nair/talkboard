import { expect, test, type WebSocketRoute } from "@playwright/test";

// The server has no key here, so the test itself is the agent at the other end of the call.
test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

test("a call: speak, type, change tabs, mute, silence, end", async ({ page }) => {
  let agent!: WebSocketRoute;
  const heard: any[] = [];
  let sound = 0;
  await page.route("**/api/studio/config", (route) => route.fulfill({ json: { hasApiKey: true, model: "" } }));
  await page.routeWebSocket("**/ws/studio/*", (ws) => {
    agent = ws;
    ws.onMessage((m) => {
      if (typeof m !== "string") return void sound++;
      heard.push(JSON.parse(m));
      if (heard.at(-1).type === "start") ws.send(JSON.stringify({ type: "live" }));
    });
  });
  const event = (e: object) => agent.send(JSON.stringify({ type: "event", event: e }));
  const says = (id: string, source: string, text: string) => (event({ event_type: "output.transcript.start", source, transcript_id: id }), event({ event_type: "output.transcript.delta", source, transcript_id: id, text }));
  const bar = page.locator(".voice");

  await page.goto("/ui");
  await page.locator(".start").getByRole("button", { name: "Talk" }).click();
  await expect(bar.getByRole("status")).toHaveText("Listening");
  await expect(page).toHaveURL(/\/ui\?d=/);
  await expect.poll(() => sound).toBeGreaterThan(3);

  says("u1", "user", "A title, please");
  await expect(page.locator(".message.user")).toHaveText("A title, please");
  const id = new URL(page.url()).searchParams.get("d");
  const node = { id: "title", component: "Text", props: { text: "Hello there" } };
  // Made on the server as the real agent does, so the page gets a real edit.
  const edit = await page.evaluate(([id, node]) => fetch(`/api/studio/documents/${id}/ops`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batch_id: crypto.randomUUID(), base_rev: 0, actor: "user", ops: [{ op: "AddNode", parent_id: "root", node }] }) }).then((r) => r.json()), [id, node] as const);
  expect(edit.rev, JSON.stringify(edit)).toBe(1);
  await expect(page.locator("#phone")).not.toContainText("Hello there");
  event({ event_type: "studio.edit", edit: { rev: edit.rev, patch: edit.patch, view: edit.view }, flags: { title: "Greeting", canUndo: true, canRedo: false } });
  event({ event_type: "studio.step", name: "apply_ops", ops: [{ op: "AddNode", node }] });
  await expect(page.locator("#phone")).toContainText("Hello there");
  await expect(page.locator(".message.step")).toHaveText("Added Text");
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Greeting");
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();

  // Silent between two steps is not finished.
  event({ event_type: "output.audio.start", mime_type: "audio/pcm;rate=24000" });
  event({ event_type: "output.audio.stop" });
  await expect(bar.getByRole("status")).toHaveText("Thinking");
  event({ event_type: "interaction.status_update", status: "idle" });
  await expect(bar.getByRole("status")).toHaveText("Listening");

  await page.getByRole("tab", { name: "Layers" }).click();
  await page.locator(".layers").getByRole("button", { name: /Hello there/ }).click();
  await expect.poll(() => heard.at(-1)).toEqual({ type: "changed", selected: "title" });
  await page.getByRole("tab", { name: "Chat" }).click();
  await page.getByLabel("Message").fill("make this bigger");
  await page.keyboard.press("Enter");
  await expect.poll(() => heard.at(-1)).toEqual({ type: "text", text: "make this bigger", selected: "title" });
  await expect(page.locator(".message.user").last()).toHaveText("make this bigger");

  await bar.getByRole("button", { name: "Microphone" }).click();
  await expect(bar.getByRole("status")).toHaveText(/Muted|Thinking/); // the fake microphone beeps, and a beep just before this counts as a question
  await bar.getByRole("button", { name: "Microphone" }).click();
  await bar.getByRole("button", { name: "Gemini’s voice" }).click();
  await expect(bar.getByRole("button", { name: "Gemini’s voice" })).toHaveAttribute("aria-pressed", "false");

  await bar.getByRole("button", { name: "End" }).click();
  await expect(bar.getByRole("button", { name: "Talk" })).toBeEnabled();
  expect(heard.at(-1)).toEqual({ type: "stop" });

  await bar.getByRole("button", { name: "Talk" }).click(); // the choice of a silent Gemini is kept
  await expect(bar.getByRole("button", { name: "Gemini’s voice" })).toHaveAttribute("aria-pressed", "false");
  agent.send(JSON.stringify({ type: "error", message: "429 quota" }));
  await expect(page.locator(".message.error")).toContainText("limit of your key");
  await bar.getByRole("button", { name: "Talk" }).click();
  await expect(bar.getByRole("status")).toBeVisible();
  await page.getByRole("button", { name: "Screens" }).click(); // leaving ends the call
  await expect.poll(() => heard.at(-1)).toEqual({ type: "stop" });
});

test("a blocked microphone is explained, and typing still works", async ({ page }) => {
  await page.route("**/api/studio/config", (route) => route.fulfill({ json: { hasApiKey: true, model: "" } }));
  await page.addInitScript(() => (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError"))));
  await page.goto("/poster");
  await page.locator(".start").getByRole("button", { name: "Talk" }).click();
  await expect(page.locator(".message.error")).toContainText("The microphone is blocked");
  await expect(page.getByLabel("Message")).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 800 });
  const [voice, board] = [(await page.locator(".voice").boundingBox())!, (await page.locator(".board").boundingBox())!];
  expect(voice.y + voice.height).toBeLessThanOrEqual(board.y + board.height);
});
