import { HttpAgent } from "@ag-ui/client";
import type { Store } from "./store";

const STOPPED = "Stopped by you";
const CANCELLED = "(The user cancelled this request. I will not continue it unless they ask for it again.)";
let stopRun: (() => void) | undefined;
export const stop = () => stopRun?.();

/** What a batch did, in a few words. */
export function describe(ops: any): string {
  if (!Array.isArray(ops)) return "Changed the design";
  const count = (...names: string[]) => ops.filter((o) => names.includes(o?.op)).length;
  const added = ops.filter((o) => o?.op === "AddNode").map((o) => o.node?.component);
  const parts = [
    added.length && `Added ${added.length > 3 ? `${added.length} parts` : added.join(", ")}`,
    count("SetProp", "UnsetProp") && `Changed ${count("SetProp", "UnsetProp")} ${count("SetProp", "UnsetProp") === 1 ? "setting" : "settings"}`,
    count("MoveNode") && `Moved ${count("MoveNode")}`,
    count("DeleteNode") && `Removed ${count("DeleteNode")}`,
    count("SetTheme") && "Changed the theme",
  ].filter(Boolean);
  return parts.join(" · ") || "Changed the design";
}

/** One typed run of the assistant over AG-UI. The design changes while it streams. */
export function ask(store: Store, text: string): Promise<void> {
  const threadId = store.id;
  const history = [...store.state.messages.filter((m) => m.role === "user" || m.role === "assistant" || m.content === STOPPED).map((m) => (m.role === "step" ? { ...m, role: "assistant" as const, content: CANCELLED } : m)), { id: crypto.randomUUID(), role: "user" as const, content: text }];
  store.say([...store.state.messages, history[history.length - 1]]);
  store.set({ busy: true });
  const agent = new HttpAgent({ url: "/api/studio/agent", threadId });
  const calls = new Map<string, { name: string; args: string }>();
  let view: any = {};

  const add = (id: string, role: "assistant" | "step" | "error", content: string) => store.say([...store.state.messages, { id, role, content }]);
  const handle = (event: any) => {
    switch (event.type) {
      case "CUSTOM":
        if (event.name === "view") view = event.value; // belongs to the state that comes next
        else if (event.name === "options") store.set({ panel: store.state.panel + 1, selected: "root" });
        break;
      case "STATE_SNAPSHOT":
        if (event.snapshot.rev !== store.state.doc.rev) store.replace(event.snapshot, view);
        break;
      case "STATE_DELTA":
        store.accept({ rev: view.rev, patch: event.delta, view });
        break;
      case "TEXT_MESSAGE_START":
        add(event.messageId, "assistant", "");
        break;
      case "TEXT_MESSAGE_CONTENT":
        store.say(store.state.messages.map((m) => (m.id === event.messageId ? { ...m, content: m.content + event.delta } : m)));
        break;
      case "TOOL_CALL_START":
        calls.set(event.toolCallId, { name: event.toolCallName, args: "" });
        break;
      case "TOOL_CALL_ARGS":
        calls.get(event.toolCallId)!.args += event.delta;
        break;
      case "TOOL_CALL_RESULT": {
        const call = calls.get(event.toolCallId);
        const { ok } = JSON.parse(event.content);
        if (call?.name === "apply_ops" && ok) add(event.toolCallId, "step", describe(JSON.parse(call.args).ops));
        if (call?.name === "lint") add(event.toolCallId, "step", "Checked the design");
        if (call?.name === "show_options" && ok) add(event.toolCallId, "step", "Put suggestions in the panel");
        break;
      }
      case "RUN_ERROR":
        add(crypto.randomUUID(), "error", event.message);
    }
  };

  return new Promise((resolve) => {
    let over = false;
    const end = (error?: Error) => {
      if (over) return;
      over = true;
      stopRun = undefined;
      if (error) add(crypto.randomUUID(), "error", readable(error));
      store.set({ busy: false });
      void store.reload().then(resolve); // for the undo button, and in case something was missed
    };
    const run = agent
      .run({ threadId, runId: crypto.randomUUID(), messages: history as any, state: {}, tools: [], context: [], forwardedProps: { selected: store.state.selected } })
      .subscribe({ next: handle, error: end, complete: () => end() });
    stopRun = () => {
      agent.abortRun();
      run.unsubscribe();
      add(crypto.randomUUID(), "step", STOPPED);
      end();
    };
  });
}

function readable(err: any): string {
  const body = String(err?.payload?.error ?? err?.payload?.detail ?? err?.message ?? "");
  const found = body.match(/"(?:error|detail)"\s*:\s*"([^"]+)"/);
  return found?.[1] ?? (body && !/fetch|network|HTTP/i.test(body) ? body : "The assistant could not be reached. Is Talkboard still running?");
}
