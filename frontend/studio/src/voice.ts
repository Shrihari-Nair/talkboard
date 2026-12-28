import { openLink } from "../../client/live-link.mjs";
import { createCaptions } from "../../src/captions.mjs";
import { createCaptionLine, createVoiceState } from "../../src/voice-state.mjs";
import { describe } from "./agent";
import type { Store } from "./store";

const SILENT = "talkboard_silent"; // the same choice as on the canvas
const DRAWING_MS = 900;

/** The open voice call about a design. It speaks to backend/studio/live.py; sound and link are those of the canvas. */
class Call {
  state = createVoiceState();
  line = createCaptionLine();
  element = new Audio();
  mic?: MediaStream;
  since = 0;
  private link?: ReturnType<typeof openLink>;
  private id = crypto.randomUUID();
  private captions = createCaptions();
  private lastWords = "";
  private steps = 0;
  private working = false; // from its first word or action until it says it is done
  private pen = 0;

  constructor(
    readonly store: Store,
    private audio: AudioContext,
  ) {
    try {
      this.element.muted = localStorage.getItem(SILENT) === "true";
    } catch {
      // private mode: Gemini speaks
    }
  }

  /** Between two steps Gemini can be silent for seconds. That is not the time to say "Listening". */
  now(): string {
    const state = this.state.state();
    return state === "listening" && this.working ? "thinking" : state;
  }

  async start() {
    this.store.set({ call: "connecting" });
    try {
      if (!navigator.mediaDevices) throw new Error(`The microphone only works at http://127.0.0.1:${location.port} or http://localhost:${location.port}.`);
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (call !== this) return mic.getTracks().forEach((t) => t.stop()); // ended while the browser was asking
      this.mic = mic;
      this.link = openLink({
        path: `/ws/studio/${this.store.id}`,
        audio: this.audio,
        mic,
        element: this.element,
        hello: { state: { selected: this.store.state.selected } },
        ops: {},
        on: { event: this.hear, toolDone() {}, reconnecting: this.state.reconnecting, closed: (problem: string) => this.end(problem) },
      });
      await this.link.ready;
      if (call !== this) return;
      this.since = Date.now();
      this.store.set({ call: "live" });
    } catch (err) {
      if (call === this) this.end(err as Error);
    }
  }

  end(problem?: string | Error) {
    if (call !== this) return;
    call = undefined;
    clearTimeout(this.pen);
    this.link?.close();
    this.mic?.getTracks().forEach((t) => t.stop());
    void this.audio.close().catch(() => {});
    this.element.srcObject = null;
    this.store.set({ call: "" });
    if (problem) this.add("error", readable(problem));
    void this.store.reload(); // in case the last change was still on its way
  }

  type(text: string) {
    this.add("user", text);
    this.link?.send({ type: "text", text, selected: this.store.state.selected });
  }

  select(selected: string) {
    this.link?.send({ type: "changed", selected });
  }

  mute(on: boolean) {
    this.mic?.getAudioTracks().forEach((t) => (t.enabled = !on));
    this.state.muted(on);
  }

  silence(on: boolean) {
    this.element.muted = on;
    try {
      localStorage.setItem(SILENT, String(on));
    } catch {
      // private mode: only for this call
    }
  }

  private add(role: "user" | "step" | "error", content: string) {
    this.store.say([...this.store.state.messages, { id: crypto.randomUUID(), role, content }]);
  }

  private hear = (event: any) => {
    const { store } = this;
    const kind: string = event.event_type;
    if (kind === "studio.edit") {
      store.accept(event.edit);
      store.set(event.flags);
    } else if (kind === "studio.step") {
      const text = event.name === "apply_ops" ? describe(event.ops) : event.name === "undo" ? "Took it back" : event.name === "redo" ? "Brought it back" : "Put suggestions in the panel";
      this.add("step", text);
      this.line.set({ id: `step-${++this.steps}`, source: "action", text });
      if (event.name === "show_options") return store.set({ panel: store.state.panel + 1, selected: "root" });
      this.state.drawing(true);
      clearTimeout(this.pen);
      this.pen = window.setTimeout(() => this.state.drawing(false), DRAWING_MS);
    } else if (kind === "error") this.add("error", readable(event.error?.message ?? ""));
    else {
      this.state.event(event);
      if (kind === "output.audio.start" || kind === "function_call") this.working = true;
      if (kind === "output.interrupted" || event.status === "idle" || (kind === "output.transcript.start" && event.source === "user")) this.working = false;
      if (kind === "output.interrupted") this.captions.markInterrupted();
      if (kind.startsWith("output.transcript.")) this.write(this.captions.handleEvent(event));
    }
  };

  /** Spoken words go into the chat, and the newest ones into the voice bar. */
  private write(rows: { id: number; source: string; text: string }[]) {
    const last = rows.at(-1);
    const words = last && `${last.id}|${last.text}`;
    if (!last || !words || words === this.lastWords) return;
    this.lastWords = words;
    this.line.set(last);
    const messages = [...this.store.state.messages];
    for (const row of rows) {
      const message = { id: `${this.id}-${row.id}`, role: row.source === "user" ? ("user" as const) : ("assistant" as const), content: row.text };
      const at = messages.findIndex((m) => m.id === message.id);
      if (at < 0) messages.push(message);
      else messages[at] = message;
    }
    this.store.say(messages);
  }
}

let call: Call | undefined;

/** audio: made in the click itself, because a browser keeps sound off that starts later. */
export function startCall(store: Store, audio: AudioContext) {
  if (call) return void audio.close();
  call = new Call(store, audio);
  return call.start();
}
export const currentCall = () => call;
export const endCall = () => call?.end();
export const typeInCall = (text: string) => call?.type(text);

addEventListener("pagehide", endCall);

function readable(problem: string | Error): string {
  const { name, message } = typeof problem === "string" ? { name: "", message: problem } : problem;
  if (name === "NotAllowedError") return "The microphone is blocked. Allow it in your browser's settings for this page, then click Talk again. You can also type.";
  if (name === "NotFoundError") return "No microphone was found. Connect one and click Talk again. You can also type.";
  if (name === "NotReadableError") return "Another app is using the microphone. Close it and click Talk again.";
  if (/quota|429|resource_exhausted/i.test(message)) return "Gemini says the limit of your key is reached. Wait a minute and try again.";
  if (/\b50[03]\b|unavailable|overloaded|timed? ?out/i.test(message)) return "Gemini could not be reached. Try again in a moment.";
  if (/api.?key|permission|unauthenticated|401|403/i.test(message)) return "Gemini did not accept the key in .env for voice calls.";
  if (/not.?found|404/i.test(message)) return "Gemini does not know the voice model. Set another one as EXCALIFLOW_LIVE_MODEL in .env.";
  return message.slice(0, 200) || "The call broke off. Click Talk to start again.";
}
