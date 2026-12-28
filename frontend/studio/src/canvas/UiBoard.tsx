import { A2uiSurface } from "@a2ui/react";
import { DndContext, DragOverlay, PointerSensor, useDraggable, useSensor, useSensors, type DragMoveEvent, type DragStartEvent } from "@dnd-kit/core";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore, type Store } from "../store";
import { dropTarget, nodeAt, type Box, type Target } from "./drop";

const measure = (frame: HTMLElement | null) => new Map<string, Box>([...(frame?.querySelectorAll<HTMLElement>("[data-id]") ?? [])].map((e) => [e.dataset.id!, e.getBoundingClientRect()]));

/** Everything that can be dragged onto the phone or within it lies inside this. */
export function UiDrag({ store, children }: { store: Store; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [drag, setDrag] = useState<{ component: string; node?: string }>();
  const [target, setTarget] = useState<Target>();
  const pointer = useRef({ x: 0, y: 0 });
  const frame = () => document.querySelector<HTMLElement>("#phone");

  const start = ({ active, activatorEvent }: DragStartEvent) => {
    const { clientX: x, clientY: y } = activatorEvent as PointerEvent;
    pointer.current = { x, y };
    const { doc } = store.state;
    if (active.data.current?.component) return setDrag({ component: active.data.current.component });
    const node = nodeAt(doc, measure(frame()), x, y);
    if (node === "root") return;
    store.select(node);
    setDrag({ component: doc.nodes[node].component, node });
  };
  const over = ({ delta }: DragMoveEvent) => {
    if (drag) setTarget(dropTarget(store.state.doc, store.catalog, measure(frame()), pointer.current.x + delta.x, pointer.current.y + delta.y, drag.node));
  };
  const end = () => {
    if (drag && target) {
      const parent = store.state.doc.nodes[target.parent];
      if (!drag.node) void store.add(drag.component, {}, target.parent, target.index);
      else if (parent.children.indexOf(drag.node) !== target.index) void store.edit({ op: "MoveNode", node_id: drag.node, new_parent_id: target.parent, index: target.index });
    }
    cancel();
  };
  const cancel = () => {
    setDrag(undefined);
    setTarget(undefined);
  };

  return (
    <DndContext sensors={sensors} onDragStart={start} onDragMove={over} onDragEnd={end} onDragCancel={cancel} autoScroll={{ acceleration: 6 }}>
      {children}
      {target && <div className="drop-line" style={{ left: target.line.left, top: target.line.top, width: target.line.right - target.line.left, height: target.line.bottom - target.line.top }} />}
      <DragOverlay dropAnimation={null}>{drag && <span className="drag-chip">{drag.component}</span>}</DragOverlay>
    </DndContext>
  );
}

export function UiBoard({ store }: { store: Store }) {
  const { doc, selected } = useStore(store);
  const surface = store.processor.getSurface("canvas");
  const phone = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState("");
  const [marks, setMarks] = useState<{ id: string; box: Box }[]>([]);
  const { setNodeRef, listeners } = useDraggable({ id: "canvas" });

  const place = useCallback(() => {
    const frame = phone.current?.getBoundingClientRect();
    if (!frame) return;
    const boxes = measure(phone.current);
    const relative = (b: Box) => ({ left: b.left - frame.left, top: b.top - frame.top, right: b.right - frame.left, bottom: b.bottom - frame.top });
    setMarks([hover, selected].filter((id) => id && id !== "root" && boxes.has(id)).map((id) => ({ id, box: relative(boxes.get(id)!) })));
  }, [hover, selected]);

  useLayoutEffect(() => {
    // A2UI draws in its own time, so follow the size of what it drew rather than guess when it is done.
    const watch = new ResizeObserver(place);
    const changes = new MutationObserver(() => {
      watch.disconnect();
      phone.current?.querySelectorAll("[data-id]").forEach((e) => watch.observe(e));
      place();
    });
    changes.observe(phone.current!, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
    phone.current!.querySelectorAll("[data-id]").forEach((e) => watch.observe(e));
    place();
    return () => (watch.disconnect(), changes.disconnect());
  }, [place, doc.rev]);

  const under = (e: { clientX: number; clientY: number }) => nodeAt(doc, measure(phone.current), e.clientX, e.clientY);
  return (
    <div className="phone">
      <div className="phone-screen">
        <div id="phone" ref={phone} className="screen" style={store.catalog.css[doc.theme] as any} inert>
          {surface && <A2uiSurface key={doc.id} surface={surface as any} />}
        </div>
        <div
          ref={setNodeRef}
          {...listeners}
          className="hit"
          data-testid="canvas"
          onPointerMove={(e) => setHover(under(e))}
          onPointerLeave={() => setHover("")}
          onClick={(e) => store.select(under(e))}
          onDoubleClick={() => document.querySelector<HTMLElement>(".panel textarea, .panel input")?.focus()}
        />
        {marks.map(({ id, box }) => (
          <div key={id + (id === selected)} className={id === selected ? "mark selected" : "mark"} style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }}>
            <span>{doc.nodes[id]?.component}</span>
          </div>
        ))}
        {doc.nodes.root.children.length === 0 && (
          <p className="empty">
            <b>An empty screen</b>
            Describe it in the chat, or drag something here.
          </p>
        )}
      </div>
    </div>
  );
}
