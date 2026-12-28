import { Icon } from "../kit/Icon";
import { useStore, type Store } from "../store";

/** The design as a list. It does everything the canvas does, without a mouse. */
export function Layers({ store }: { store: Store }) {
  const { doc, selected } = useStore(store);
  const poster = store.catalog.type === "poster";
  const row = (id: string, depth: number): React.ReactNode => {
    const { component, props, children } = doc.nodes[id];
    const words = String(props.text || props.label || props.title || props.alt || props.kind || props.name || "").replaceAll("\n", " ");
    return (
      <li key={id}>
        <button type="button" aria-current={id === selected} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => store.select(id)}>
          <Icon name={store.catalog.components[component].icon as any} size="sm" />
          <b>{id === "root" ? (poster ? "Sheet" : "Screen") : component}</b>
          <span>{words}</span>
        </button>
        {children.length > 0 && <ul>{(poster ? children.toReversed() : children).map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <div className="layers">
      <ul>{row("root", 0)}</ul>
      <p className="hint">{poster ? "The top of the list is in front. Arrow keys move the selected part, with Shift they resize it." : "Arrow keys walk through the list, with Alt they move the selected part."}</p>
    </div>
  );
}
