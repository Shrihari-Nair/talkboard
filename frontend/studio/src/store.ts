import { MessageProcessor } from "@a2ui/web_core";
import jsonpatch from "fast-json-patch";
import { useSyncExternalStore } from "react";
import { api, newId, type Catalog, type Doc, type Edit, type Flags, type Look, type Node, type Op, type View } from "./api";
import { canvasCatalog } from "./canvas/catalog";
import { panelCatalog } from "./panel/catalog";

export type Message = { id: string; role: "user" | "assistant" | "step" | "error"; content: string };
type State = Flags & { doc: Doc; svg: string; look: Look; selected: string; busy: boolean; messages: Message[]; notice: string; panel: number; asked: number; call: "" | "connecting" | "live" };

/** The open design in the browser. It never changes a design itself: it sends operations and shows what comes back. */
export class Store {
  state: State;
  processor = new MessageProcessor([canvasCatalog, panelCatalog] as any[]);
  private listeners = new Set<() => void>();
  private loading?: Promise<void>;
  private timer = 0;
  private turn = 0;

  constructor(
    readonly catalog: Catalog,
    readonly id: string,
    first: Flags & { doc: Doc; view: View },
  ) {
    const { doc, view, ...flags } = first;
    this.state = { ...flags, doc, svg: "", look: {}, selected: "root", busy: false, messages: this.remembered(), notice: "", panel: 0, asked: 0, call: "" };
    this.draw(view);
    this.processor.model.onAction.subscribe((action: any) => void this.panelAction(action.name, action.context ?? {}));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  set(change: Partial<State>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((l) => l());
  }

  // ---- what the server says

  private draw(view: View) {
    if (view.svg !== undefined) this.state = { ...this.state, svg: view.svg };
    if (view.look) this.state = { ...this.state, look: view.look };
    if (view.a2ui?.length) this.show(view.a2ui);
  }

  private show(messages: object[]) {
    for (const message of messages as any[]) {
      const surface = message.createSurface?.surfaceId;
      if (surface && this.processor.getSurface(surface)) this.processor.processMessages([{ version: "1.0", deleteSurface: { surfaceId: surface } }] as any);
      this.processor.processMessages([message]);
    }
  }

  /** A revision can arrive twice, as an answer and in the stream of a run. It counts only if it is exactly the next one. */
  accept(edit: { rev: number; patch: object[]; view: View }) {
    const { doc } = this.state;
    if (edit.rev <= doc.rev) return;
    if (edit.rev > doc.rev + 1) return void this.reload();
    const next: Doc = jsonpatch.applyPatch(doc, edit.patch as any, false, false).newDocument;
    this.draw(edit.view);
    const selected = next.nodes[this.state.selected] ? this.state.selected : "root";
    this.set({ doc: next, selected });
  }

  replace(doc: Doc, view: View) {
    if (doc.rev < this.state.doc.rev) return;
    this.draw(view);
    this.set({ doc, selected: doc.nodes[this.state.selected] ? this.state.selected : "root" });
  }

  reload() {
    this.loading ??= api<Flags & { doc: Doc; view: View }>(`/documents/${this.id}`)
      .then(({ doc, view, ...flags }) => {
        this.replace(doc, view);
        this.set(flags);
      })
      .catch((err) => this.notify(err.message))
      .finally(() => (this.loading = undefined));
    return this.loading;
  }

  // ---- what the user does

  async send(path: string, body?: object): Promise<boolean> {
    try {
      const { rev, patch, view, ...flags } = await api<Edit>(`/documents/${this.id}${path}`, "POST", body);
      if (rev !== undefined) this.accept({ rev, patch, view });
      this.set(flags);
      return true;
    } catch (err) {
      this.notify((err as Error).message);
      return false;
    }
  }

  edit(...ops: Op[]) {
    return ops.length ? this.send("/ops", { batch_id: crypto.randomUUID(), base_rev: this.state.doc.rev, actor: "user", ops }) : Promise.resolve(true);
  }

  select = (id: string) => this.set({ selected: this.state.doc.nodes[id] ? id : "root" });

  async add(component: string, props: Node["props"] = {}, parent?: string, index?: number) {
    const id = newId();
    let at = parent;
    if (!at) {
      // next to what is selected, or inside it
      const { doc, selected } = this.state;
      at = this.catalog.components[doc.nodes[selected].component].container ? selected : (this.parentOf(selected)?.id ?? "root");
      if (at !== selected) index = this.state.doc.nodes[at].children.indexOf(selected) + 1;
      if (this.catalog.type === "poster") index = undefined;
    }
    if (await this.edit({ op: "AddNode", node: { id, component, props }, parent_id: at, index })) this.select(id);
  }

  async duplicate(id: string) {
    const { nodes } = this.state.doc;
    const parent = this.parentOf(id);
    if (!parent) return;
    const ops: Op[] = [];
    const copy = (from: string, into: string, index?: number): string => {
      const node = nodes[from];
      const made = newId();
const own = this.catalog.components[node.component].props;
      const beside = (key: "x" | "y") => Math.min(Number(node.props[key] ?? own[key].default) + 1, 28);
      const shift: Node["props"] = this.catalog.type === "poster" ? { x: beside("x"), y: beside("y") } : {};
      ops.push({ op: "AddNode", node: { id: made, component: node.component, props: { ...node.props, ...shift } }, parent_id: into, index });
      node.children.forEach((child) => copy(child, made));
      return made;
    };
    const made = copy(id, parent.id, parent.children.indexOf(id) + 1);
    if (await this.edit(...ops)) this.select(made);
  }

  async remove(id: string) {
    const parent = this.parentOf(id);
    if (!parent) return;
    const at = parent.children.indexOf(id);
    const next = parent.children[at + 1] ?? parent.children[at - 1] ?? parent.id;
    if (await this.edit({ op: "DeleteNode", node_id: id })) this.select(next);
  }

  /** One step up or down among its neighbours. */
  move(id: string, by: number) {
    const parent = this.parentOf(id);
    if (!parent) return;
    const index = parent.children.indexOf(id) + by;
    if (index >= 0 && index < parent.children.length) void this.edit({ op: "MoveNode", node_id: id, new_parent_id: parent.id, index });
  }

  parentOf(id: string): Node | undefined {
    return Object.values(this.state.doc.nodes).find((n) => n.children.includes(id));
  }

  private async panelAction(name: string, context: any) {
    if (name === "set_prop") {
      const node = this.state.doc.nodes[context.node_id];
      const now = node && (node.props[context.key] ?? this.catalog.components[node.component].props[context.key].default);
      if (node && now !== context.value && !(await this.edit({ op: "SetProp", node_id: context.node_id, key: context.key, value: context.value }))) this.set({ panel: this.state.panel + 1 });
    } else if (name === "set_theme") {
      if (context.value !== this.state.doc.theme) await this.edit({ op: "SetTheme", theme: context.value });
    } else if (name === "apply_fix") await this.send("/fix", context);
    else if (name === "apply_option") {
      await this.send(`/options/${context.index}`);
      this.set({ panel: this.state.panel + 1 });
    } else if (name === "select") this.select(context.node_id);
  }

  /** Fetches the controls for the selected node. The server makes them from the catalog. */
  async loadPanel() {
    const { selected } = this.state;
    const turn = ++this.turn;
    const first = !this.processor.getSurface("panel");
    try {
      const { messages } = await api<{ messages: object[] }>(`/documents/${this.id}/panel?node=${selected}&first=${first}`);
      if (turn !== this.turn) return; // a newer one is on its way
      this.show(messages);
      this.set({ asked: this.state.asked + 1 });
    } catch (err) {
      this.notify((err as Error).message);
    }
  }

  notify = (notice: string) => {
    clearTimeout(this.timer);
    this.set({ notice });
    this.timer = window.setTimeout(() => this.set({ notice: "" }), 6000);
  };

  // ---- the chat

  private remembered(): Message[] {
    try {
      return JSON.parse(localStorage.getItem(`studio-chat-${this.id}`) ?? "[]");
    } catch {
      return [];
    }
  }

  say(messages: Message[]) {
    this.set({ messages });
    try {
      localStorage.setItem(`studio-chat-${this.id}`, JSON.stringify(messages.slice(-60)));
    } catch {
      // private mode: the chat is gone after a reload, the design is not
    }
  }
}

export function useStore(store: Store): State {
  return useSyncExternalStore(store.subscribe, () => store.state);
}
