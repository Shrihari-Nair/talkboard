import { useEffect, useRef, useState, type PointerEvent as Pointer } from "react";
import type { Op } from "../api";
import { useStore, type Store } from "../store";

type Rect = { x: number; y: number; w: number; h: number };
type Drag = { id: string; edge: string; from: Rect; rect: Rect; startX: number; startY: number; moved: boolean };
const EDGES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high);

export function PosterBoard({ store, pen, onPenDone }: { store: Store; pen: string; onPenDone: () => void }) {
  const { doc, svg, selected } = useStore(store);
  const sheet = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag>();
  const [line, setLine] = useState<[number, number][]>([]);
  const { grid, formats, components } = store.catalog;
  const get = (id: string, key: string) => doc.nodes[id].props[key] ?? components[doc.nodes[id].component].props[key].default;
  const rectOf = (id: string): Rect => ({ x: +get(id, "x"), y: +get(id, "y"), w: +get(id, "w"), h: +get(id, "h") });
  const { w: width, h: height } = formats[String(get("root", "format"))];
  const layers = doc.nodes.root.children;

  // The picture itself moves with the pointer, not only its outline.
  useEffect(() => {
    const layer = drag && art.current?.querySelector<SVGGElement>(`[data-layer="${drag.id}"]`);
    if (!layer) return;
    const { from, rect } = drag;
    const [cw, ch] = [width / grid, height / grid];
    if (drag.edge === "move") layer.setAttribute("transform", `translate(${(rect.x - from.x) * cw} ${(rect.y - from.y) * ch})`);
    return () => layer.removeAttribute("transform");
  }, [drag, svg, width, height, grid]);

  const at = (e: Pointer): [number, number] => {
    const box = sheet.current!.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * grid, ((e.clientY - box.top) / box.height) * grid];
  };

  /** The top layer under the pointer. The selected one wins, so that something underneath can be dragged. */
  const layerAt = (x: number, y: number, keepSelected: boolean) => {
    const inside = (id: string) => {
      const r = rectOf(id);
      const turn = (-Number(get(id, "rotate")) * Math.PI) / 180;
      const [cw, ch] = [width / grid, height / grid];
      const [dx, dy] = [(x - r.x - r.w / 2) * cw, (y - r.y - r.h / 2) * ch];
      const [ux, uy] = [dx * Math.cos(turn) - dy * Math.sin(turn), dx * Math.sin(turn) + dy * Math.cos(turn)];
      return Math.abs(ux) <= (r.w * cw) / 2 && Math.abs(uy) <= (r.h * ch) / 2;
    };
    if (keepSelected && selected !== "root" && inside(selected)) return selected;
    return layers.findLast(inside) ?? "root";
  };

  const down = (e: Pointer, edge = "move") => {
    if (e.button) return;
    e.stopPropagation();
    const [x, y] = at(e);
    sheet.current!.setPointerCapture(e.pointerId);
    if (pen) return setLine([[x, y]]);
    const id = edge === "move" ? layerAt(x, y, true) : selected;
    if (id === "root") return store.select("root");
    const from = rectOf(id);
    setDrag({ id, edge, from, rect: from, startX: x, startY: y, moved: false });
  };

  const moveTo = (e: Pointer) => {
    const [x, y] = at(e);
    if (pen && line.length) return setLine([...line, [x, y]]);
    if (!drag) return;
    const dx = Math.round(x - drag.startX);
    const dy = Math.round(y - drag.startY);
    const { from, edge } = drag;
    const rect = { ...from };
    if (edge === "move") {
      rect.x = clamp(from.x + dx, -16, 28);
      rect.y = clamp(from.y + dy, -16, 28);
    } else {
      if (edge.includes("e")) rect.w = clamp(from.w + dx, 1, 48);
      if (edge.includes("s")) rect.h = clamp(from.h + dy, 1, 48);
      if (edge.includes("w")) rect.w = from.w + from.x - (rect.x = clamp(from.x + dx, Math.max(-16, from.x + from.w - 48), Math.min(28, from.x + from.w - 1)));
      if (edge.includes("n")) rect.h = from.h + from.y - (rect.y = clamp(from.y + dy, Math.max(-16, from.y + from.h - 48), Math.min(28, from.y + from.h - 1)));
    }
    setDrag({ ...drag, rect, moved: drag.moved || Math.hypot(x - drag.startX, y - drag.startY) > 0.2 });
  };

  const up = async (e: Pointer) => {
    if (pen && line.length) {
      const points = line;
      setLine([]);
      return drawn(points);
    }
    if (!drag) return;
    const { id, rect, from, moved } = drag;
    if (!moved) {
      setDrag(undefined);
      return store.select(layerAt(...at(e), false)); // a plain click takes what is on top
    }
    if (id !== selected) store.select(id);
    const ops: Op[] = (["x", "y", "w", "h"] as const).filter((k) => rect[k] !== from[k]).map((key) => ({ op: "SetProp", node_id: id, key, value: rect[key] }));
    await store.edit(...ops);
    setDrag(undefined);
  };

  /** A line drawn by hand becomes a Drawing: its box snaps to the grid, its path keeps the exact points. */
  const drawn = async (points: [number, number][]) => {
    if (points.length < 3) return;
    const made = freehand(points, width, height, grid);
    await store.add("Drawing", { ...made, stroke: pen, strokeWidth: made.strokeWidth }, "root");
    onPenDone();
  };

  const shown = drag?.moved ? drag : undefined;
  const r = selected !== "root" && doc.nodes[selected] ? (shown?.id === selected ? shown.rect : rectOf(selected)) : undefined;
  return (
    <div className="sheet-area" style={{ "--ratio": width / height } as any} onPointerDown={() => store.select("root")}>
      <div ref={sheet} className={`sheet${pen ? " drawing" : ""}`} data-testid="sheet" onPointerDown={(e) => down(e)} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={() => (setDrag(undefined), setLine([]))}>
        <div ref={art} className="art" dangerouslySetInnerHTML={{ __html: svg }} />
        {shown && <div className="grid-lines" />}
        {line.length > 1 && (
          <svg className="stroke" viewBox={`0 0 ${grid} ${grid}`} preserveAspectRatio="none">
            <polyline points={line.map((p) => p.join(",")).join(" ")} vectorEffect="non-scaling-stroke" stroke={store.catalog.themes[doc.theme].colors[pen]} />
          </svg>
        )}
        {r && !pen && (
          <div className="mark selected" style={{ left: `${(r.x / grid) * 100}%`, top: `${(r.y / grid) * 100}%`, width: `${(r.w / grid) * 100}%`, height: `${(r.h / grid) * 100}%`, rotate: `${get(selected, "rotate")}deg` }}>
            <span>{doc.nodes[selected].component}</span>
            {EDGES.map((edge) => (
              <i key={edge} className={`handle ${edge}`} onPointerDown={(e) => down(e, edge)} />
            ))}
          </div>
        )}
        {!layers.length && !pen && (
          <p className="empty">
            <b>A blank sheet</b>
            Say what the poster is for, or add something from the left.
          </p>
        )}
      </div>
    </div>
  );
}

export function freehand(points: [number, number][], width: number, height: number, grid: number) {
  const [cw, ch] = [width / grid, height / grid];
  const px = points.map(([x, y]) => [x * cw, y * ch]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = clamp(Math.floor(Math.min(...xs)), -16, 28);
  const y = clamp(Math.floor(Math.min(...ys)), -16, 28);
  const w = clamp(Math.ceil(Math.max(...xs)) - x, 1, 48);
  const h = clamp(Math.ceil(Math.max(...ys)) - y, 1, 48);
  // The same mapping as in svg.py: a 100 by 100 square in the middle of the box.
  const side = Math.min(w * cw, h * ch);
  const [left, top] = [x * cw + (w * cw - side) / 2, y * ch + (h * ch - side) / 2];
  const scale = 100 / side;
  const apart = Math.max(4, Math.hypot(w * cw, h * ch) / 160); // fewer points than the mouse sends, and never too many for the path
  const kept = px.filter((p, i, all) => i === 0 || i === all.length - 1 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0).reduce<number[][]>((out, p) => (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) >= apart ? [...out, p] : out), []);
  const pos = kept.slice(0, 380).map(([a, b]) => [(a - left) * scale, (b - top) * scale]);
  const f = (v: number) => String(Math.round(v * 10) / 10);
  let path = `M${f(pos[0][0])} ${f(pos[0][1])}`;
  for (let i = 1; i < pos.length - 1; i++) path += `Q${f(pos[i][0])} ${f(pos[i][1])} ${f((pos[i][0] + pos[i + 1][0]) / 2)} ${f((pos[i][1] + pos[i + 1][1]) / 2)}`;
  path += `L${f(pos[pos.length - 1][0])} ${f(pos[pos.length - 1][1])}`;
  return { path, x, y, w, h, fill: "none", strokeWidth: clamp(Math.round(9 * scale), 1, 20) };
}
