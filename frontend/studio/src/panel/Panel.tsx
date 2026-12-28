import { A2uiSurface } from "@a2ui/react";
import { useEffect } from "react";
import { Icon } from "../kit/Icon";
import { useStore, type Store } from "../store";

export function Panel({ store }: { store: Store }) {
  const { doc, selected, panel, catalog } = { ...useStore(store), catalog: store.catalog };
  useEffect(() => {
    const wait = setTimeout(() => void store.loadPanel(), 30); // several revisions in a row need one panel
    return () => clearTimeout(wait);
  }, [store, doc.rev, selected, panel]);
  const surface = store.processor.getSurface("panel");
  const parent = store.parentOf(selected);
  const at = parent?.children.indexOf(selected) ?? 0;
  const front = catalog.type === "poster";
  return (
    <aside className="panel" aria-label="Settings">
      {parent && (
        <div className="node-tools">
          <button type="button" className={front ? "" : "up"} title={front ? "One layer back" : "Move up"} aria-label={front ? "One layer back" : "Move up"} disabled={at === 0} onClick={() => store.move(selected, -1)}>
            <Icon name="chevron-down" size="sm" />
          </button>
          <button type="button" className={front ? "up" : ""} title={front ? "One layer forward" : "Move down"} aria-label={front ? "One layer forward" : "Move down"} disabled={at === parent.children.length - 1} onClick={() => store.move(selected, 1)}>
            <Icon name="chevron-down" size="sm" />
          </button>
          <button type="button" onClick={() => void store.duplicate(selected)}>Duplicate</button>
          <button type="button" className="danger" onClick={() => void store.remove(selected)}>Delete</button>
        </div>
      )}
      {surface && <A2uiSurface surface={surface as any} />}
    </aside>
  );
}
