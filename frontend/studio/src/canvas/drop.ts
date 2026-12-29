import type { Catalog, Doc } from "../api";

export type Box = { left: number; top: number; right: number; bottom: number };
export type Target = { parent: string; index: number; line: Box };

const holds = (b: Box, x: number, y: number, edge = 0) => x >= b.left + edge && x <= b.right - edge && y >= b.top + edge && y <= b.bottom - edge;

/** The innermost node under the pointer. */
export function nodeAt(doc: Doc, boxes: Map<string, Box>, x: number, y: number): string {
  let at = "root";
  for (;;) {
    const inner = doc.nodes[at].children.find((c) => boxes.has(c) && holds(boxes.get(c)!, x, y));
    if (!inner) return at;
    at = inner;
  }
}

/** Where a dragged node would land. Near the edge of a container it goes next to it instead of into it. */
export function dropTarget(doc: Doc, catalog: Catalog, boxes: Map<string, Box>, x: number, y: number, dragged?: string): Target | undefined {
  if (!boxes.has("root") || !holds(boxes.get("root")!, x, y, -24)) return;
  let parent = "root";
  for (;;) {
    const inner = doc.nodes[parent].children.find((c) => c !== dragged && catalog.components[doc.nodes[c].component].container && boxes.has(c) && holds(boxes.get(c)!, x, y, 7));
    if (!inner) break;
    parent = inner;
  }
  const across = !!catalog.components[doc.nodes[parent].component].across;
  const area = boxes.get(parent)!;
  const others = doc.nodes[parent].children.filter((c) => c !== dragged && boxes.has(c)).map((c) => boxes.get(c)!);
  const middle = (b: Box) => (across ? (b.left + b.right) / 2 : (b.top + b.bottom) / 2);
  const found = others.findIndex((b) => (across ? x : y) < middle(b));
  const index = found < 0 ? others.length : found;
  const [before, after] = [others[index - 1], others[index]];
  const [low, high] = across ? (["left", "right"] as const) : (["top", "bottom"] as const);
  const at = before && after ? (before[high] + after[low]) / 2 : before ? before[high] + 3 : after ? after[low] - 3 : area[low] + 8;
  const line = across ? { left: at - 1.5, right: at + 1.5, top: area.top + 4, bottom: area.bottom - 4 } : { top: at - 1.5, bottom: at + 1.5, left: area.left + 6, right: area.right - 6 };
  return { parent, index, line };
}
