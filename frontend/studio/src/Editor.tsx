import { useEffect, useState } from "react";
import { UiBoard, UiDrag } from "./canvas/UiBoard";
import { PosterBoard } from "./canvas/PosterBoard";
import { Export } from "./Export";
import { Icon } from "./kit/Icon";
import { Panel } from "./panel/Panel";
import { Add } from "./side/Add";
import { Chat } from "./side/Chat";
import { Layers } from "./side/Layers";
import { useStore, type Store } from "./store";
import { VoiceBar } from "./VoiceBar";
import type { Op } from "./api";

const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && !!e.target.closest("input, textarea, select, [contenteditable]");

function useKeys(store: Store, clearPen: () => void) {
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const { doc, selected, busy } = store.state;
      const key = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      const done = () => e.preventDefault();
      if (typing(e)) return; // the text field has its own undo
      if (command && (key === "z" || key === "y")) {
        done();
        if (!busy) void store.send(key === "y" || e.shiftKey ? "/redo" : "/undo");
      } else if (command && key === "d" && selected !== "root") {
        done();
        void store.duplicate(selected);
      } else if (command) return;
      else if (key === "escape") {
        clearPen();
        store.select(store.parentOf(selected)?.id ?? "root");
      } else if ((key === "delete" || key === "backspace") && selected !== "root") {
        done();
        void store.remove(selected);
      } else if (key.startsWith("arrow") && (e.target === document.body || (e.target as HTMLElement).closest?.(".layers, .board"))) {
        const back = key === "arrowup" || key === "arrowleft";
        if (store.catalog.type === "poster" && selected !== "root") {
          done();
          const across = key === "arrowleft" || key === "arrowright";
          const prop = e.shiftKey ? (across ? "w" : "h") : across ? "x" : "y";
          const spec = store.catalog.components[doc.nodes[selected].component].props[prop];
          const value = Number(doc.nodes[selected].props[prop] ?? spec.default) + (back ? -1 : 1);
          if (value >= spec.min! && value <= spec.max!) void store.edit({ op: "SetProp", node_id: selected, key: prop, value } as Op);
        } else if (key === "arrowup" || key === "arrowdown") {
          done();
          if (e.altKey) return store.move(selected, back ? -1 : 1);
          const order: string[] = [];
          const walk = (id: string) => (order.push(id), doc.nodes[id].children.forEach(walk));
          walk("root");
          store.select(order[Math.min(Math.max(order.indexOf(selected) + (back ? -1 : 1), 0), order.length - 1)]);
        }
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [store, clearPen]);
}

const TABS = ["Chat", "Add", "Layers"] as const;

export function Editor({ store, hasKey, back }: { store: Store; hasKey: boolean; back: () => void }) {
  const { title, canUndo, canRedo, busy, notice, look } = useStore(store);
  const [tab, setTab] = useState<(typeof TABS)[number] | "Edit">("Chat");
  const [pen, setPen] = useState("");
  const [exporting, setExporting] = useState(false);
  const [name, setName] = useState<string>();
  const poster = store.catalog.type === "poster";
  useKeys(store, () => setPen(""));
  useEffect(() => void (document.title = `${title} · Talkboard`), [title]);
  const rename = () => {
    if (name?.trim() && name !== title) void store.send("/title", { title: name.trim() });
    setName(undefined);
  };
  const side = tab === "Edit" ? "Chat" : tab;
  const inside = (
    <div className="editor" data-tab={tab}>
      <header className="bar">
        <a href="/" className="brand" aria-label="Talkboard home"><i /></a>
        <button type="button" onClick={back}>{poster ? "Posters" : "Screens"}</button>
        <input className="title" aria-label="Name" maxLength={80} value={name ?? title} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        <button type="button" disabled={!canUndo || busy} title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => store.send("/undo")}><Icon name="arrow-left" size="sm" />Undo</button>
        <button type="button" disabled={!canRedo || busy} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={() => store.send("/redo")}>Redo<Icon name="arrow-right" size="sm" /></button>
        <button type="button" className="primary" onClick={() => setExporting(true)}>Export</button>
      </header>
      <section className="side" aria-label="Tools">
        <div role="tablist" className="tabs">
          {TABS.map((t) => <button type="button" role="tab" key={t} aria-selected={t === side} onClick={() => setTab(t)}>{t}</button>)}
          <button type="button" role="tab" className="edit-tab" aria-selected={tab === "Edit"} onClick={() => setTab("Edit")}>Edit</button>
        </div>
        {side === "Chat" ? <Chat store={store} hasKey={hasKey} /> : side === "Add" ? <Add key={JSON.stringify(look)} store={store} pen={pen} setPen={setPen} /> : <Layers store={store} />}
      </section>
      <section className={`board${busy ? " busy" : ""}`} aria-label="Design">
        {poster ? <PosterBoard store={store} pen={pen} onPenDone={() => {}} /> : <UiBoard store={store} />}
      </section>
      {hasKey && <VoiceBar store={store} />}
      <Panel store={store} />
      {notice && <p role="alert" className="notice">{notice}</p>}
      {exporting && <Export store={store} close={() => setExporting(false)} />}
    </div>
  );
  return <UiDrag store={store}>{inside}</UiDrag>;
}
