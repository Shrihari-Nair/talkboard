import { useEffect, useRef, useState } from "react";
import { ask, stop } from "../agent";
import { useStore, type Store } from "../store";
import { typeInCall } from "../voice";

const IDEAS = {
  ui: ["A login screen with Google sign-in and a forgot password link", "A recipe page for shakshuka with steps", "Settings for a meditation app, dark"],
  poster: ["A poster for a night swim at the old harbour", "Film club: three heist movies in March", "A lost cat poster, but charming"],
};

export function Chat({ store, hasKey }: { store: Store; hasKey: boolean }) {
  const { messages, busy, selected, doc, call } = useStore(store);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages, busy]);
  const waiting = busy || call === "connecting";
  const send = (words = text) => {
    if (!words.trim() || waiting || !hasKey) return;
    setText("");
    if (call) typeInCall(words.trim());
    else void ask(store, words.trim());
  };
  return (
    <div className="chat">
      <div className="messages" aria-live="polite">
        {!messages.length && (
          <div className="ideas">
            <p>{hasKey ? "Type or say what you need. For example:" : "The assistant needs GEMINI_API_KEY in .env. You can add, edit, check and export everything without it."}</p>
            {hasKey && IDEAS[store.catalog.type].map((idea) => <button type="button" key={idea} onClick={() => send(idea)}>{idea}</button>)}
          </div>
        )}
        {messages.map((m) => (
          <p key={m.id} className={`message ${m.role}`}>{m.content}</p>
        ))}
        {busy && <p className="message working">Working</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => (e.preventDefault(), send())}>
        {selected !== "root" && <small>About: {doc.nodes[selected]?.component}</small>}
        <textarea
          rows={3}
          value={text}
          disabled={!hasKey}
          aria-label="Message"
          placeholder={store.catalog.type === "ui" ? "Add a sign-up link below the button" : "Make the headline shorter and louder"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), send())}
        />
        {busy ? <button type="button" className="send" onClick={stop}>Stop</button> : <button className="send" disabled={!text.trim() || waiting || !hasKey}>Send</button>}
      </form>
    </div>
  );
}
