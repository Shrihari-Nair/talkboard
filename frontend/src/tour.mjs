// When a walkthrough moves on. The agent plans the stops and words the questions (backend/tour.py); this part
// runs in the page because it is timed by what the speaker plays and the microphone hears.

const LET_SOUND_END_MS = 120;
const SOUND_LIMIT_MS = 1500;
const NO_ANSWER_MS = 7000;
const COUGH_MS = 2500; // after the last sound: words arrive about a second after a sentence ends
const NOISE_LIMIT_MS = 20_000;

/**
 * Runs a tour. The app leads: it asks Gemini for one sentence per box and moves the camera when the
 * last one has been heard, so voice and picture cannot drift apart. The next sentence is asked for a
 * moment earlier, which hides Gemini's half second of thinking behind the camera move.
 *
 * send(i): have the agent ask Gemini about stop i. visit(stop): move the camera. onPause(), onDone().
 * Call event() with every live event and tick({ quiet }) about ten times a second.
 */
export function createTour({ send, visit, hasBox, onPause, onDone, now = () => performance.now() }) {
  let stops = [];
  let i = 0;
  let mode = 'off'; // off, on, paused
  let askedAt = 0;
  let answered = false;
  let silentStops = 0;
  let leaving = null; // { since, to }: a sentence has ended, the camera leaves when it has been heard
  let user = null; // { since, heardAt, cut }: someone may be speaking
  let utterances = new Set(); // transcripts that began during this tour

  const ask = () => {
    askedAt = now();
    answered = false;
    return i;
  };
  const nextStop = from => {
    let n = from;
    while (n < stops.length && !hasBox(stops[n].id)) n++;
    return n;
  };
  const begin = at => {
    i = at;
    mode = 'on';
    silentStops = 0;
    leaving = user = null;
    utterances = new Set();
    visit(stops[i]);
    return ask();
  };
  const leave = () => {
    const to = nextStop(i + 1);
    leaving = { since: now(), to };
    if (to >= stops.length) return;
    i = to;
    send(ask());
  };
  const pause = () => {
    if (mode !== 'on') return;
    mode = 'paused';
    leaving = user = null;
    onPause();
  };

  return {
    get active() { return mode === 'on'; },
    get paused() { return mode === 'paused'; },
    position: () => (mode === 'off' || stops.length === 0 ? null : { at: i + 1, of: stops.length, name: stops[i].name }),
    /** Starts at the first stop and returns its number, for the agent to ask about. */
    begin(list) {
      stops = list;
      return begin(0);
    },
    /** Goes on with the sentence that was cut off, or returns null when there is nothing to continue. */
    resume() {
      const at = mode === 'paused' ? nextStop(i) : stops.length;
      return at < stops.length ? begin(at) : null;
    },
    pause,
    stop() {
      mode = 'off';
      leaving = user = null;
    },
    event(ev) {
      if (mode !== 'on') return;
      const type = ev?.event_type;
      if (type === 'output.transcript.start' && ev.source === 'user') {
        user = { since: now(), heardAt: now(), cut: user?.cut || false };
        utterances.add(ev.transcript_id);
      } else if (type === 'output.interrupted') {
        user = { since: user?.since ?? now(), heardAt: now(), cut: true };
      } else if (type === 'output.transcript.delta' && utterances.has(ev.transcript_id) && String(ev.text || '').trim()) {
        pause();
      } else if (type === 'output.audio.start') {
        answered = true;
        silentStops = 0;
      } else if (type === 'interaction.status_update' && ev.status === 'idle' && answered && !user) {
        leave();
      } else if (type === 'interaction.status_update' && ev.status === 'idle' && user) {
        user.idle = true;
      }
    },
    /** The microphone picks up sound. */
    heardSomething() {
      if (user) user.heardAt = now();
    },
    tick({ quiet = true } = {}) {
      if (mode !== 'on') return;
      if (user) {
        if (now() - user.heardAt < COUGH_MS && now() - user.since < NOISE_LIMIT_MS) return;
        // Nobody said a word after all.
        const { cut, idle } = user;
        user = null;
        if (cut) send(ask());
        else if (idle && answered) leave();
      }
      if (leaving) {
        const waited = now() - leaving.since;
        if ((!quiet || waited < LET_SOUND_END_MS) && waited < SOUND_LIMIT_MS) return;
        const { to } = leaving;
        leaving = null;
        if (to < stops.length) visit(stops[to]);
        else {
          mode = 'off';
          stops = [];
          onDone();
        }
      } else if (!answered && now() - askedAt > NO_ANSWER_MS) {
        if (++silentStops > 1) pause();
        else leave();
      }
    }
  };
}
