import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useStore, type Store } from "./store";

export function save(data: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

export const fileName = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "design";

/** The SVG carries its fonts and pictures, so the browser can turn it into a picture as it is. */
export async function toPng(svg: string, width: number): Promise<Blob> {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    image.src = url;
    await image.decode();
    await new Promise((done) => setTimeout(done, 150)); // fonts and pictures inside an SVG can come a moment after it
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round((width * image.naturalHeight) / image.naturalWidth);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("The picture could not be made"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function Export({ store, close }: { store: Store; close: () => void }) {
  const { title, doc } = useStore(store);
  const dialog = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState<Record<string, string>>();
  const [shown, setShown] = useState("Screen.tsx");
  const [state, setState] = useState("");
  const poster = store.catalog.type === "poster";
  useEffect(() => {
    dialog.current!.showModal();
    api<{ files: Record<string, string> }>(`/documents/${store.id}/export`, "POST").then(({ files }) => setFiles(files), (err) => setState(err.message));
  }, [store]);
  const png = async (width: number) => {
    setState("Making the picture…");
    try {
      save(await toPng(files!["poster.svg"], width), `${fileName(title)}.png`);
      setState("Saved");
    } catch (err) {
      setState((err as Error).message);
    }
  };
  const format = poster ? store.catalog.formats[String(doc.nodes.root.props.format ?? "portrait")] : undefined;
  return (
    <dialog ref={dialog} className={poster ? "export" : "export code"} onClose={close} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <header>
        <h2>{poster ? "Save the poster" : "React code"}</h2>
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current!.close()}>×</button>
      </header>
      {files && poster && format && (
        <div className="ways">
          <button type="button" onClick={() => png(format.w)}><b>PNG</b>{format.w} × {format.h}, for sharing</button>
          <button type="button" onClick={() => png(format.w * 3)}><b>PNG, large</b>{format.w * 3} × {format.h * 3}, for printing</button>
          <button type="button" onClick={() => save(new Blob([files["poster.svg"]], { type: "image/svg+xml" }), `${fileName(title)}.svg`)}><b>SVG</b>sharp at every size, with its fonts inside</button>
        </div>
      )}
      {files && !poster && (
        <>
          <p>Unpack it into a React project and use <code>{"<Screen />"}</code>. It needs nothing but React.</p>
          <div className="code-view">
            <nav>{Object.keys(files).map((f) => <button type="button" key={f} aria-current={f === shown} onClick={() => setShown(f)}>{f}</button>)}</nav>
            <pre tabIndex={0}>{files[shown]}</pre>
          </div>
          <footer>
            <button type="button" onClick={() => navigator.clipboard.writeText(files[shown]).then(() => setState(`Copied ${shown}`), () => setState("Copying is not allowed here"))}>Copy this file</button>
            <a className="primary" href={`/api/studio/documents/${store.id}/export.zip`} download>Download all (.zip)</a>
          </footer>
        </>
      )}
      <p role="status">{state || (files ? "" : "Preparing…")}</p>
    </dialog>
  );
}
