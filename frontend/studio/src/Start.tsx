import { useEffect, useState } from "react";
import { api, type Catalog, type Doc, type Kind } from "./api";
import { Still } from "./canvas/catalog";
import { Mic } from "./VoiceBar";

type Saved = { id: string; title: string; updated: string; rev: number };
const WORDS = {
  ui: { title: "Design a screen", ask: "A checkout for a ceramics shop, with a gift option", empty: "Empty screen", go: "Design it" },
  poster: { title: "Make a poster", ask: "A lantern walk on the first Friday of November", empty: "Blank sheet", go: "Make it" },
};

/** A small picture of a design. */
function Thumb({ kind, catalog, path, picture }: { kind: Kind; catalog: Catalog; path: string; picture: string }) {
  const [doc, setDoc] = useState<Doc>();
  useEffect(() => {
    if (kind === "ui") api<any>(path).then((d) => setDoc(d.doc ?? d), () => {});
  }, [kind, path]);
  if (kind === "poster") return <span className="thumb poster-thumb"><img src={picture} alt="" loading="lazy" /></span>;
  return <span className="thumb ui-thumb">{doc && <Still doc={doc} css={catalog.css[doc.theme]} />}</span>;
}

export function Start({ kind, catalog, hasKey, open }: { kind: Kind; catalog: Catalog; hasKey: boolean; open: (id: string, prompt?: string, sound?: AudioContext) => void }) {
  const [saved, setSaved] = useState<Saved[]>([]);
  const [all, setAll] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const words = WORDS[kind];
  const fail = (err: Error) => setError(err.message);
  useEffect(() => void api<Saved[]>(`/documents?type=${kind}`).then(setSaved, fail), [kind]);
  const create = (template?: string, prompt?: string, sound?: AudioContext) => api<{ id: string }>("/documents", "POST", { type: kind, template }).then(({ id }) => open(id, prompt, sound), fail);
  const remove = async (d: Saved) => {
    if (!confirm(`Delete “${d.title}”? This cannot be undone.`)) return;
    await api(`/documents/${d.id}`, "DELETE").then(() => setSaved(saved.filter((s) => s !== d)), fail);
  };
  return (
    <main className="start">
      <nav>
        <a href="/" className="brand"><i />Talkboard</a>
        <a href="/canvas">Canvas</a>
        <a href="/ui" aria-current={kind === "ui" ? "page" : undefined}>Screens</a>
        <a href="/poster" aria-current={kind === "poster" ? "page" : undefined}>Posters</a>
      </nav>
      <h1>{words.title}</h1>
      <form onSubmit={(e) => (e.preventDefault(), text.trim() && void create(undefined, text.trim()))}>
        <input value={text} disabled={!hasKey} aria-label="What do you need?" placeholder={hasKey ? words.ask : "Add GEMINI_API_KEY to .env to start from a description"} onChange={(e) => setText(e.target.value)} />
        <button disabled={!text.trim()}>{words.go}</button>
        {hasKey && <button type="button" className="talk" onClick={() => create(undefined, undefined, new AudioContext())}><Mic />Talk</button>}
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      <h2>Start from</h2>
      <div className={`cards ${kind}`}>
        <div className="saved">
          <span className="thumb blank">+</span>
          <button type="button" className="card-link" onClick={() => create()}>{words.empty}</button>
        </div>
        {Object.entries(catalog.templates).map(([key, { name }]) => (
          <div key={key} className="saved">
            <Thumb kind={kind} catalog={catalog} path={`/templates/${kind}/${key}`} picture={`/api/studio/templates/poster/${key}.svg`} />
            <button type="button" className="card-link" onClick={() => create(key)}>{name}</button>
          </div>
        ))}
      </div>
      {saved.length > 0 && (
        <>
          <h2>Your {kind === "ui" ? "screens" : "posters"}</h2>
          <div className={`cards ${kind}`}>
            {saved.slice(0, all ? undefined : 10).map((d) => (
              <div key={d.id} className="saved">
                <Thumb kind={kind} catalog={catalog} path={`/documents/${d.id}`} picture={`/api/studio/documents/${d.id}/poster.svg?rev=${d.rev}`} />
                <button type="button" className="card-link" onClick={() => open(d.id)}>{d.title}</button>
                <button type="button" className="delete" aria-label={`Delete ${d.title}`} onClick={() => remove(d)}>×</button>
              </div>
            ))}
          </div>
          {saved.length > 10 && !all && <button type="button" className="more" onClick={() => setAll(true)}>Show all {saved.length}</button>}
        </>
      )}
    </main>
  );
}
