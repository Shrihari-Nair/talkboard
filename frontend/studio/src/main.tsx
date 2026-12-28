import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ask } from "./agent";
import { api, kindOfPage, type Catalog } from "./api";
import "./app.css";
import { Editor } from "./Editor";
import "./kit/kit.css";
import { Start } from "./Start";
import { Store } from "./store";
import { startCall } from "./voice";

const kind = kindOfPage();
const idInAddress = () => new URLSearchParams(location.search).get("d") ?? "";

function App() {
  const [base, setBase] = useState<{ catalog: Catalog; hasKey: boolean }>();
  const [id, setId] = useState(idInAddress);
  const [store, setStore] = useState<Store>();
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = kind === "ui" ? "Screens · Talkboard" : "Posters · Talkboard";
    Promise.all([api<Catalog>(`/catalog/${kind}`), api<{ hasApiKey: boolean }>("/config")]).then(([catalog, config]) => setBase({ catalog, hasKey: config.hasApiKey }), (err) => setError(err.message));
    const move = () => (setStore(undefined), setId(idInAddress()));
    addEventListener("popstate", move);
    return () => removeEventListener("popstate", move);
  }, []);

  const load = useCallback(async (catalog: Catalog, id: string, prompt?: string, sound?: AudioContext) => {
    try {
      const first = await api<any>(`/documents/${id}`);
      if (first.doc.type !== kind) return void location.replace(`/${first.doc.type}?d=${id}`);
      const made = new Store(catalog, id, first);
      setStore(made);
      if (prompt) void ask(made, prompt);
      if (sound) void startCall(made, sound);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (base && id && store?.id !== id) void load(base.catalog, id);
  }, [base, id]);

  const open = (next: string, prompt?: string, sound?: AudioContext) => {
    history.pushState(null, "", `/${kind}?d=${next}`);
    if (prompt || sound) void load(base!.catalog, next, prompt, sound).then(() => setId(next));
    else setId(next);
  };
  const back = () => {
    history.pushState(null, "", `/${kind}`);
    setStore(undefined);
    setId("");
  };

  if (error)
    return (
      <main className="start">
        <h1>That did not work</h1>
        <p>{error}</p>
        <p><a href={`/${kind}`}>Start again</a></p>
      </main>
    );
  if (!base || (id && !store)) return null;
  return store ? <Editor key={store.id} store={store} hasKey={base.hasKey} back={back} /> : <Start kind={kind} catalog={base.catalog} hasKey={base.hasKey} open={open} />;
}

createRoot(document.getElementById("root")!).render(<App />);
