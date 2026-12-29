export type Json = string | number | boolean;
export type Node = { id: string; component: string; props: Record<string, Json>; children: string[] };
export type Doc = { id: string; type: Kind; catalog_id: string; theme: string; rev: number; nodes: Record<string, Node> };
export type Kind = "ui" | "poster";
export type Op =
  | { op: "AddNode"; node: Omit<Node, "children">; parent_id: string; index?: number }
  | { op: "DeleteNode"; node_id: string }
  | { op: "MoveNode"; node_id: string; new_parent_id: string; index?: number }
  | { op: "SetProp"; node_id: string; key: string; value: Json }
  | { op: "SetTheme"; theme: string };
export type Look = Record<string, string>; // CSS variables for a screen, colors for a poster
export type View = { a2ui?: object[]; svg?: string; look?: Look };
export type Flags = { title: string; canUndo: boolean; canRedo: boolean };
export type Edit = Flags & { rev: number; patch: object[]; view: View };
export type Prop = { type: string; label: string; default: Json; min?: number; max?: number; values?: string[] };
export type Component = { description: string; container?: boolean; across?: boolean; rootOnly?: boolean; group: string; icon: string; props: Record<string, Prop> };
export type Catalog = {
  type: Kind;
  grid: number;
  formats: Record<string, { label: string; w: number; h: number }>;
  components: Record<string, Component>;
  themes: Record<string, { label: string; colors: Record<string, string> }>;
  templates: Record<string, { name: string }>;
};

export async function api<T>(path: string, method = "GET", body?: object | Blob): Promise<T> {
  const raw = body instanceof Blob;
  const answer = await fetch(`/api/studio${path}`, {
    method,
    headers: body && !raw ? { "Content-Type": "application/json" } : undefined,
    body: raw ? body : body && JSON.stringify(body),
  }).catch(() => {
    throw new Error("Talkboard is not running. Start it again, then try once more.");
  });
  const data = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new Error(typeof data.error === "string" ? data.error : typeof data.detail === "string" ? data.detail : `Something went wrong (${answer.status})`);
  return data;
}

export const newId = () => `n_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
export const kindOfPage = (): Kind => (location.pathname.startsWith("/poster") ? "poster" : "ui");
