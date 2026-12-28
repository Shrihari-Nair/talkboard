import { useDraggable } from "@dnd-kit/core";
import type { Store } from "../store";
import { Icon } from "../kit/Icon";

const SAMPLE: Record<string, Record<string, string>> = { Button: { label: "Continue" }, Text: { text: "Write something" } };

function Part({ store, name }: { store: Store; name: string }) {
  const spec = store.catalog.components[name];
  const { setNodeRef, listeners } = useDraggable({ id: `new-${name}`, data: { component: name }, disabled: store.catalog.type !== "ui" });
  return (
    <button type="button" ref={setNodeRef} {...listeners} title={spec.description} onClick={() => void store.add(name, SAMPLE[name])}>
      <Icon name={spec.icon as any} size="sm" />
      {name}
    </button>
  );
}

export function Add({ store, pen, setPen }: { store: Store; pen: string; setPen: (color: string) => void }) {
  const { components, type, themes } = store.catalog;
  const groups = Object.groupBy(Object.keys(components).filter((n) => !components[n].rootOnly), (n) => components[n].group);
  const colors = themes[store.state.doc.theme].colors;
  return (
    <div className="add">
      {type === "poster" && (
        <section className="pen">
          <h3>Draw by hand</h3>
          <div className="swatches">
            {Object.entries(colors).map(([name, color]) => (
              <button type="button" key={name} aria-label={`Draw in ${name}`} title={name} aria-pressed={pen === name} style={{ background: color }} onClick={() => setPen(pen === name ? "" : name)} />
            ))}
          </div>
          <p>{pen ? "Draw on the sheet. Press Esc to stop." : "Pick a color, then draw on the sheet."}</p>
        </section>
      )}
      {Object.entries(groups).map(([group, names]) => (
        <section key={group}>
          <h3>{group}</h3>
          <div className="parts">{names!.map((name) => <Part key={name} store={store} name={name} />)}</div>
        </section>
      ))}
      {type === "ui" && <p className="hint">Click to add, or drag onto the screen.</p>}
    </div>
  );
}
