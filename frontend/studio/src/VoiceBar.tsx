import { useEffect, useRef, useState } from "react";
import { createVoiceMeter } from "../../client/voice-meter.mjs";
import { useStore, type Store } from "./store";
import { currentCall, endCall, startCall } from "./voice";

const WORDS: Record<string, string> = { listening: "Listening", thinking: "Thinking", drawing: "Designing", talking: "Gemini", muted: "Muted", reconnecting: "Reconnecting" };
const TIPS: Record<string, string> = { muted: "Gemini can’t hear you", reconnecting: "One moment" };

const Drawn = ({ paths }: { paths: string[] }) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths.map((d) => <path key={d} d={d} />)}
  </svg>
);
const MIC = ["M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3"];
const SPEAKER = "M11 5 6 9H2v6h4l5 4Z";
export const Mic = () => <Drawn paths={MIC} />;

/** Talk about the design, or type in the chat: both work, also at the same time. */
export function VoiceBar({ store }: { store: Store }) {
  const { call, busy } = useStore(store);
  useEffect(() => endCall, [store]);
  if (call === "live") return <div className="voice live"><Live store={store} /></div>;
  return (
    <div className="voice">
      <button type="button" className="talk" disabled={busy || call === "connecting"} onClick={() => void startCall(store, new AudioContext())}>
        <Mic />
        {call === "connecting" ? "Connecting" : "Talk"}
      </button>
      {call === "connecting" && <button type="button" onClick={endCall}>Cancel</button>}
    </div>
  );
}

function Live({ store }: { store: Store }) {
  const { selected, doc } = useStore(store);
  const [call] = useState(currentCall);
  const [now, setNow] = useState({ state: "listening", text: "", time: "0:00" });
  const [muted, setMuted] = useState(false);
  const [silent, setSilent] = useState(() => !!call?.element.muted);
  const shape = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!call?.mic || !shape.current) return;
    const meter = createVoiceMeter(shape.current);
    meter.start({ mic: call.mic, speaker: () => call.element.srcObject, state: () => call.now(), onLevel: call.state.level });
    const look = () => {
      const state = call.now();
      const text = state in TIPS ? "" : (call.line.current()?.text ?? "");
      const seconds = Math.floor((Date.now() - call.since) / 1000);
      const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      setNow((old) => (old.state === state && old.text === text && old.time === time ? old : { state, text, time }));
    };
    const timer = setInterval(look, 100);
    return () => (clearInterval(timer), meter.stop());
  }, [call]);
  useEffect(() => call?.select(selected), [call, selected]);

  const tip = TIPS[now.state] ?? (doc.nodes.root.children.length ? "Say what to change" : "Say what you need");
  return (
    <>
      <canvas ref={shape} aria-hidden="true" />
      <b role="status">{WORDS[now.state]}</b>
      <span className="caption" data-tip={!now.text}><bdi>{now.text || tip}</bdi></span>
      <time>{now.time}</time>
      <button type="button" aria-label="Microphone" aria-pressed={!muted} title={muted ? "Unmute microphone" : "Mute microphone"} onClick={() => (call?.mute(!muted), setMuted(!muted))}>
        <Drawn paths={muted ? [...MIC, "M3 3l18 18"] : MIC} />
      </button>
      <button type="button" aria-label="Gemini’s voice" aria-pressed={!silent} title={silent ? "Turn on Gemini’s voice" : "Turn off Gemini’s voice"} onClick={() => (call?.silence(!silent), setSilent(!silent))}>
        <Drawn paths={[SPEAKER, silent ? "m16 9 6 6M22 9l-6 6" : "M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"]} />
      </button>
      <button type="button" className="end" onClick={endCall}>End</button>
    </>
  );
}
