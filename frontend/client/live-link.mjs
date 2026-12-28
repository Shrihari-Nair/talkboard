// The page's end of a voice call: a WebSocket to the agent (backend/agent.py), the microphone and the speaker.
// Used by the canvas and, with another path, by the studio (studio/src/voice.ts).
// Sound travels as binary messages, everything else as JSON.

const NO_SERVER = 'No answer from the Talkboard server. Is it still running?';

/**
 * audio: an AudioContext made in the click that started the call. mic: its stream. element: plays Gemini's voice.
 * hello: { state, frame }, the board to start with. ops: see board-ops.mjs.
 * on: { event(ev), toolDone(drew), reconnecting(on), closed(message) }. closed() is not called after close().
 * Returns { ready, send, close }. ready resolves when Gemini is on the line.
 */
export function openLink({ path = '/ws/live', audio, mic, element, hello, ops, on }) {
  let socket = null;
  let closing = false;
  const send = message => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(message instanceof ArrayBuffer ? message : JSON.stringify(message));
  };

  async function answer({ id, op, args }) {
    try {
      send({ type: 'reply', id, value: (await ops[op](args)) ?? null });
    } catch (err) {
      console.error(`[talkboard] ${op}:`, err);
      send({ type: 'reply', id, error: err?.message || 'The canvas failed' });
    }
  }

  function createSpeaker() {
    const speaker = new AudioWorkletNode(audio, 'speaker', { numberOfInputs: 0, outputChannelCount: [1] });
    // Through an audio element, so the meter, the walkthrough film and echo cancellation all hear it.
    const out = audio.createMediaStreamDestination();
    speaker.connect(out);
    element.srcObject = out.stream;
    element.play().catch(() => {});
    return speaker.port;
  }

  function listenToMic() {
    const recorder = new AudioWorkletNode(audio, 'mic', { outputChannelCount: [1] });
    recorder.port.onmessage = ({ data }) => send(data);
    audio.createMediaStreamSource(mic).connect(recorder);
    recorder.connect(audio.destination); // silent, but a node that leads nowhere may not run
  }

  async function open() {
    await audio.audioWorklet.addModule('/audio-worklet.js').catch(() => { throw new Error(NO_SERVER); });
    if (closing) return;
    const speaker = createSpeaker();
    let rate = 24000;
    let live = false;
    let problem = '';
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`);
    socket.binaryType = 'arraybuffer';
    await new Promise((resolve, reject) => {
      const heard = {
        call: answer,
        event({ event }) {
          if (event.event_type === 'output.interrupted') speaker.postMessage({ flush: true });
          if (event.event_type === 'output.audio.start') rate = Number(/rate=(\d+)/.exec(event.mime_type)?.[1]) || rate;
          on.event(event);
        },
        tool_done: msg => on.toolDone(msg.drew),
        reconnecting: msg => on.reconnecting(msg.on),
        error(msg) {
          problem = msg.message;
          socket.close(); // the agent may still be tidying up
        },
        live() {
          live = true;
          listenToMic();
          resolve();
        }
      };
      socket.onopen = () => send({ type: 'start', ...hello });
      socket.onmessage = ({ data }) => {
        if (closing) return;
        if (data instanceof ArrayBuffer) {
          speaker.postMessage({ sound: data, rate }, [data]);
          return;
        }
        const msg = JSON.parse(data);
        heard[msg.type](msg);
      };
      socket.onclose = ({ code }) => {
        if (closing || !live) reject(new Error(problem || NO_SERVER));
        else on.closed(problem || (code === 1000 ? '' : NO_SERVER));
      };
    });
  }

  return {
    ready: open(),
    send,
    close() {
      closing = true;
      send({ type: 'stop' });
      socket?.close();
    }
  };
}
