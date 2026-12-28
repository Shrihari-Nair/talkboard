// src/captions.mjs
var MAX_LINES = 3;
var MAX_INTERRUPTED_IDS = 64;
function createCaptions() {
  const openStreams = /* @__PURE__ */ new Map();
  const interruptedIds = /* @__PURE__ */ new Set();
  const rows = [];
  let nextRowId = 1;
  function appendText(source, text, transcriptId) {
    const latest = rows.at(-1);
    if (latest && latest.source === source && latest.transcriptId === transcriptId) {
      latest.text += text;
      return;
    }
    const trimmed = text.trimStart();
    if (!trimmed) return;
    rows.push({ id: nextRowId++, source, text: trimmed, transcriptId });
    while (rows.length > MAX_LINES) rows.shift();
  }
  return {
    reset() {
      openStreams.clear();
      interruptedIds.clear();
      rows.length = 0;
    },
    markInterrupted() {
      for (const [id, stream] of openStreams.entries()) {
        if (stream.source === "model") {
          openStreams.delete(id);
          if (id !== void 0 && id !== null) {
            interruptedIds.add(id);
            if (interruptedIds.size > MAX_INTERRUPTED_IDS) {
              const oldest = interruptedIds.values().next().value;
              interruptedIds.delete(oldest);
            }
          }
        }
      }
    },
    handleEvent(event) {
      if (!event || typeof event !== "object") return rows.map((r) => ({ ...r }));
      const tid = event.transcript_id;
      if (event.event_type === "output.transcript.start") {
        if (tid !== void 0 && tid !== null) interruptedIds.delete(tid);
        openStreams.set(tid, { source: event.source ?? "model" });
      } else if (event.event_type === "output.transcript.delta" && event.transcription_type !== "interim" && event.text) {
        if (tid !== void 0 && tid !== null && interruptedIds.has(tid)) {
          return rows.map((r) => ({ ...r }));
        }
        const stream = openStreams.get(tid);
        const source = stream?.source || event.source;
        if (source) appendText(source, event.text, tid);
      } else if (event.event_type === "output.transcript.stop") {
        openStreams.delete(tid);
        if (tid !== void 0 && tid !== null) interruptedIds.delete(tid);
      }
      return rows.map((r) => ({ ...r }));
    }
  };
}

// src/name-match.mjs
var BOXES = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
var EVERYDAY = /* @__PURE__ */ new Set(["a", "an", "and", "all", "at", "be", "box", "by", "do", "for", "from", "i", "in", "is", "it", "me", "my", "no", "not", "of", "on", "or", "so", "that", "the", "this", "to", "up", "we", "yes", "you"]);
var words = (s) => String(s || "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
function matchNames(sentence, elements) {
  const said = words(sentence);
  if (said.length === 0) return [];
  const byName = /* @__PURE__ */ new Map();
  let longest = 0;
  for (const e of elements) {
    if (!e || !BOXES.has(e.type)) continue;
    const label = words(String(e.text || "").split("\n")[0]);
    const name = label.join("");
    if (!name || label.length === 1 && EVERYDAY.has(name)) continue;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(e.id);
    longest = Math.max(longest, name.length);
  }
  const ids = [];
  for (let i = 0; i < said.length; ) {
    let best = null;
    let run = "";
    for (let j = i; j < said.length && run.length <= longest; j++) {
      run += said[j];
      const name = byName.has(run) ? run : byName.has(run.replace(/s$/, "")) ? run.replace(/s$/, "") : null;
      if (name) best = { name, next: j + 1 };
    }
    if (best) ids.push(...byName.get(best.name));
    i = best ? best.next : i + 1;
  }
  return [...new Set(ids)];
}

// src/voice-state.mjs
var QUIET_MS = 250;
var THINKING_LIMIT_MS = 9e3;
var DRAWING_LIMIT_MS = 8e3;
var VOICE_LEVEL = 0.02;
function createVoiceState({ now = () => performance.now() } = {}) {
  let userWords;
  let hearing;
  let loudest;
  let lastVoiceAt;
  let thinkingSince;
  let talking;
  let drawingSince;
  let muted;
  let reconnecting;
  const api = {
    reset() {
      hearing = false;
      loudest = 0;
      lastVoiceAt = null;
      thinkingSince = null;
      talking = false;
      drawingSince = null;
      muted = false;
      reconnecting = false;
    },
    event(ev) {
      const type = ev?.event_type;
      const source = ev?.source;
      if (type === "output.transcript.start" && source === "user") {
        hearing = true;
        userWords = ev.transcript_id;
        loudest = 0;
        lastVoiceAt = null;
        thinkingSince = null;
      } else if (type === "function_call") {
        hearing = false;
        thinkingSince = now();
      } else if (type === "output.transcript.stop" && hearing && ev.transcript_id === userWords) {
        hearing = false;
        thinkingSince ??= now();
      } else if (type === "output.audio.start" || type === "output.transcript.start" && source === "model") {
        talking = true;
        thinkingSince = null;
      } else if (type === "output.audio.stop") {
        talking = false;
      } else if (type === "output.interrupted") {
        talking = false;
        thinkingSince = null;
      } else if (type === "interaction.status_update" && ev.status === "idle") {
        talking = false;
        thinkingSince = null;
      }
    },
    /** Microphone loudness (RMS, 0 to 1), as often as it is measured. */
    level(rms) {
      if (!hearing) return;
      loudest = Math.max(loudest, rms);
      if (rms > VOICE_LEVEL && rms > loudest * 0.2) {
        lastVoiceAt = now();
        thinkingSince = null;
      } else if (lastVoiceAt !== null && thinkingSince === null && now() - lastVoiceAt >= QUIET_MS && now() - lastVoiceAt < THINKING_LIMIT_MS) {
        thinkingSince = now();
      }
    },
    drawing(on) {
      drawingSince = on ? now() : null;
    },
    muted(on) {
      muted = Boolean(on);
      if (muted) hearing = false;
    },
    reconnecting(on) {
      reconnecting = Boolean(on);
      hearing = false;
      talking = false;
      thinkingSince = null;
    },
    state() {
      if (reconnecting) return "reconnecting";
      if (drawingSince !== null && now() - drawingSince < DRAWING_LIMIT_MS) return "drawing";
      if (talking) return "talking";
      if (thinkingSince !== null && now() - thinkingSince < THINKING_LIMIT_MS) return "thinking";
      return muted ? "muted" : "listening";
    }
  };
  api.reset();
  return api;
}
var HOLD_MS = { user: 850, action: 1200, model: 0 };
var LINE_LIFE_MS = 6e3;
function createCaptionLine({ now = () => performance.now() } = {}) {
  let shown = null;
  let queue = [];
  const put = (row) => {
    shown = { ...row, since: shown?.id === row.id ? shown.since : now(), touched: now() };
  };
  const held = () => shown && now() - shown.since < (HOLD_MS[shown.source] ?? 0);
  return {
    /** row: { id, source: 'user' | 'action' | 'model', text }. The same id again updates that line. */
    set(row) {
      const clean = { id: row.id, source: row.source, text: String(row.text || "").replace(/\s+/g, " ").trim() };
      if (!clean.text) return;
      if (shown?.id === clean.id) {
        if (shown.text !== clean.text) put(clean);
        return;
      }
      if (clean.source === "user") {
        queue = [];
        put(clean);
        return;
      }
      const waiting = queue.findIndex((q) => q.id === clean.id);
      if (waiting >= 0) queue[waiting] = clean;
      else if (held() || queue.length > 0) queue.push(clean);
      else put(clean);
    },
    current() {
      if (queue.length > 0 && !held()) put(queue.shift());
      if (shown && now() - shown.touched > LINE_LIFE_MS) shown = null;
      return shown && { id: shown.id, source: shown.source, text: shown.text };
    },
    clear() {
      shown = null;
      queue = [];
    }
  };
}

// src/arrow-router.mjs
var BOX_TYPES = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
function isBox(el) {
  return Boolean(el && BOX_TYPES.has(el.type));
}
function toRect(el) {
  const w = Number(el.width) || 160;
  const h = Number(el.height) || 70;
  const x = Number(el.x) || 0;
  const y = Number(el.y) || 0;
  return { id: el.id, type: el.type, x, y, w, h, r: x + w, b: y + h, cx: x + w / 2, cy: y + h / 2 };
}
function overlaps(a, b) {
  return a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
}
function pointInRect(p, r, pad) {
  return p.x > r.x - pad && p.x < r.r + pad && p.y > r.y - pad && p.y < r.b + pad;
}
function pointInShape(p, r, pad) {
  if (r.type !== "ellipse" && r.type !== "diamond") return pointInRect(p, r, pad);
  const u = Math.abs(p.x - r.cx) / Math.max(1, r.w / 2 + pad);
  const v = Math.abs(p.y - r.cy) / Math.max(1, r.h / 2 + pad);
  return (r.type === "ellipse" ? u * u + v * v : u + v) < 1;
}
function pathClear(samples, all, pad, inside = pointInRect) {
  let x = Infinity;
  let y = Infinity;
  let r0 = -Infinity;
  let b0 = -Infinity;
  for (const p of samples) {
    x = Math.min(x, p.x);
    r0 = Math.max(r0, p.x);
    y = Math.min(y, p.y);
    b0 = Math.max(b0, p.y);
  }
  const m = Math.max(0, pad) + 1;
  const rects = all.filter((r) => r.x - m <= r0 && r.r + m >= x && r.y - m <= b0 && r.b + m >= y);
  if (rects.length === 0) return true;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1] || a;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
    for (let k = 0; k < steps; k++) {
      const p = { x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps };
      for (const r of rects) if (inside(p, r, pad)) return false;
    }
  }
  return true;
}
function toLine(path) {
  const samples = path.filter((p, i) => i === 0 || i === path.length - 1 || p.tx !== path[i + 1].tx || p.ty !== path[i + 1].ty || p.tx !== path[i - 1].tx || p.ty !== path[i - 1].ty);
  let x = Infinity;
  let y = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const p of samples) {
    if (p.x < x) x = p.x;
    if (p.x > r) r = p.x;
    if (p.y < y) y = p.y;
    if (p.y > b) b = p.y;
  }
  return { s: samples, x, y, r, b };
}
var turn = (a, b, p) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
function linesCross(A, B) {
  if (A.x > B.r || A.r < B.x || A.y > B.b || A.b < B.y) return false;
  const [a, b] = [A.s, B.s];
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1];
    const q = a[i];
    const x = Math.min(p.x, q.x);
    const r = Math.max(p.x, q.x);
    const y = Math.min(p.y, q.y);
    const bottom = Math.max(p.y, q.y);
    if (r < B.x || x > B.r || bottom < B.y || y > B.b) continue;
    for (let j = 1; j < b.length; j++) {
      const m = b[j - 1];
      const n = b[j];
      if (m.x < x && n.x < x || m.x > r && n.x > r || m.y < y && n.y < y || m.y > bottom && n.y > bottom) continue;
      if (turn(p, q, m) * turn(p, q, n) < 0 && turn(m, n, p) * turn(m, n, q) < 0) return true;
    }
  }
  return false;
}
function findCollisions(elements, geometryOf) {
  const rects = elements.filter(isBox).map(toRect);
  const rectOf = new Map(rects.map((r) => [r.id, r]));
  const hits = [];
  for (const el of elements) {
    if (!el || el.type !== "arrow") continue;
    const from = rectOf.get(el.startBinding?.elementId);
    const to = rectOf.get(el.endBinding?.elementId);
    const samples = geometryOf(el)?.samples;
    if (!samples) continue;
    for (const r of rects) {
      const own = r === from || r === to;
      if (!own && (from && overlaps(r, from) || to && overlaps(r, to))) continue;
      if (!pathClear(samples, [r], own ? -3 : 0, own ? pointInShape : pointInRect)) hits.push({ arrowId: el.id, fromId: from?.id || null, toId: to?.id || null, boxId: r.id });
    }
  }
  return hits;
}
function findArrowCrossings(elements, geometryOf) {
  const lines = [];
  for (const el of elements) {
    const s = el?.type === "arrow" ? geometryOf(el)?.samples : null;
    if (!s || s.length < 2) continue;
    lines.push({ id: el.id, ...toLine(s) });
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (linesCross(lines[i], lines[j])) out.push([lines[i].id, lines[j].id]);
    }
  }
  return out;
}
function boardIssues(elements, geometryOf) {
  const rects = elements.filter((e) => isBox(e) && e.type !== "sticky" && e.type !== "text").map(toRect);
  const contains = (a, b) => a.x <= b.x && a.y <= b.y && a.r >= b.r && a.b >= b.b;
  const boxOverlaps = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const [a, b] = [rects[i], rects[j]];
      if (overlaps(a, b) && !contains(a, b) && !contains(b, a)) boxOverlaps.push([a.id, b.id]);
    }
  }
  return {
    through: findCollisions(elements, geometryOf).map((h) => [h.arrowId, h.boxId]),
    crossings: findArrowCrossings(elements, geometryOf),
    overlaps: boxOverlaps
  };
}

// src/graph-layout.mjs
var LANE = 34;
var ORDER_ROUNDS = 10;
var ALIGN_ROUNDS = 10;
var ROW_MAX = 5;
var SCREEN = { width: 1600, height: 900 };
var READABLE = 0.68;
var ROW_GAP = 104;
function layersOf(ids, links) {
  const out = new Map(ids.map((id) => [id, []]));
  const inDegree = new Map(ids.map((id) => [id, 0]));
  for (const [f, t] of links) {
    if (f === t || !out.has(f) || !out.has(t) || out.get(f).includes(t)) continue;
    out.get(f).push(t);
    inDegree.set(t, inDegree.get(t) + 1);
  }
  const forward = new Map(ids.map((id) => [id, []]));
  const visit = /* @__PURE__ */ new Map();
  const walk = (u) => {
    visit.set(u, 1);
    for (const v of out.get(u)) {
      if (visit.get(v) === 1) continue;
      forward.get(u).push(v);
      if (!visit.get(v)) walk(v);
    }
    visit.set(u, 2);
  };
  for (const id of ids) if (inDegree.get(id) === 0) walk(id);
  for (const id of ids) if (!visit.get(id)) walk(id);
  const layer = new Map(ids.map((id) => [id, 0]));
  const settle = (step) => {
    for (let pass = 0, changed = true; changed && pass <= ids.length; pass++) {
      changed = false;
      for (const id of ids) changed = step(id) || changed;
    }
  };
  settle((id) => {
    let changed = false;
    for (const v of forward.get(id)) {
      if (layer.get(v) > layer.get(id)) continue;
      layer.set(v, layer.get(id) + 1);
      changed = true;
    }
    return changed;
  });
  settle((id) => {
    const next = forward.get(id).map((v) => layer.get(v));
    if (next.length === 0 || Math.min(...next) - 1 <= layer.get(id)) return false;
    layer.set(id, Math.min(...next) - 1);
    return true;
  });
  const first = Math.min(...layer.values());
  for (const [id, l] of layer) layer.set(id, l - first);
  return layer;
}
function crossingsBetween(links, index) {
  let n = 0;
  const ends = links.map((s) => [index.get(s.a) + s.pa * 0.98, index.get(s.b) + s.pb * 0.98]);
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      if ((ends[i][0] - ends[j][0]) * (ends[i][1] - ends[j][1]) < -1e-9) n++;
    }
  }
  return n;
}
function spread(wanted, weights, apart) {
  const offsets = [0];
  for (let i = 0; i < apart.length; i++) offsets.push(offsets[i] + apart[i]);
  const blocks = [];
  wanted.forEach((w, i) => {
    let block = { sum: (w - offsets[i]) * weights[i], weight: weights[i], count: 1 };
    while (blocks.length > 0 && blocks.at(-1).sum / blocks.at(-1).weight > block.sum / block.weight) {
      const last = blocks.pop();
      block = { sum: last.sum + block.sum, weight: last.weight + block.weight, count: last.count + block.count };
    }
    blocks.push(block);
  });
  return blocks.flatMap((b) => Array(b.count).fill(b.sum / b.weight)).map((v, i) => v + offsets[i]);
}
function placeLinked(units, links, gaps) {
  const byId = new Map(units.map((u) => [u.id, u]));
  const layer = layersOf(units.map((u) => u.id), links.map((l) => [l.f, l.t]));
  const layers = Array.from({ length: Math.max(...layer.values()) + 1 }, () => []);
  for (const u of units) layers[layer.get(u.id)].push(u.id);
  const sizeOf = (id) => byId.get(id)?.across ?? 0;
  const steps = layers.slice(1).map(() => []);
  const taken = /* @__PURE__ */ new Set();
  links.forEach((l, n) => {
    const back = layer.get(l.f) > layer.get(l.t);
    const [from, to, pFrom, pTo] = back ? [l.t, l.f, l.pt, l.pf] : [l.f, l.t, l.pf, l.pt];
    const [start, end] = [layer.get(from), layer.get(to)];
    const key = `${from}|${to}|${pFrom}|${pTo}`;
    if (start === end || taken.has(key)) return;
    taken.add(key);
    let a = from;
    let pa = pFrom;
    for (let k = start + 1; k <= end; k++) {
      const b = k === end ? to : `lane:${n}:${k}`;
      const pb = k === end ? pTo : 0;
      if (k < end) layers[k].push(b);
      const ratio = (id, p) => sizeOf(id) ? p / sizeOf(id) : 0;
      const lanes = !byId.has(a) + !byId.has(b);
      steps[k - 1].push({ a, b, oa: pa, ob: pb, pa: ratio(a, pa), pb: ratio(b, pb), weight: [1, 2, 5][lanes], back });
      a = b;
      pa = pb;
    }
  });
  const indexOf = (order) => new Map(order.map((id, i) => [id, i]));
  const hintOf = (id) => byId.get(id)?.hint;
  const cost = (orders2) => {
    const index = orders2.map(indexOf);
    let n = 0;
    steps.forEach((s, k) => {
      n += crossingsBetween(s, new Map([...index[k], ...index[k + 1]]));
    });
    for (const order of orders2) {
      const hinted = order.filter((id) => hintOf(id) !== void 0);
      for (let i = 0; i < hinted.length; i++) for (let j = i + 1; j < hinted.length; j++) if (hintOf(hinted[i]) > hintOf(hinted[j]) + 1) n += 0.9;
    }
    return n;
  };
  const sortBy = (order, valueOf) => {
    const value = new Map(order.map((id, i) => [id, valueOf(id) ?? i]));
    return [...order].sort((x, y) => value.get(x) - value.get(y));
  };
  const barycenters = (k, neighbours, side) => {
    const index = indexOf(neighbours);
    const sums = /* @__PURE__ */ new Map();
    for (const s of side === "before" ? steps[k - 1] : steps[k]) {
      const [me, other, port] = side === "before" ? [s.b, s.a, s.pa] : [s.a, s.b, s.pb];
      const sum = sums.get(me) || [0, 0];
      sums.set(me, [sum[0] + index.get(other) + port, sum[1] + 1]);
    }
    return (id) => sums.has(id) ? sums.get(id)[0] / sums.get(id)[1] : void 0;
  };
  let best = null;
  const consider = (orders2) => {
    const c = cost(orders2);
    if (!best || c < best.cost - 1e-9) best = { cost: c, orders: orders2.map((o) => [...o]) };
  };
  const swapNeighbours = (orders2) => {
    for (let round = 0, better = true; better && round < 4; round++) {
      better = false;
      orders2.forEach((order, k) => {
        const local = (o) => {
          const idx = indexOf(o);
          let n = 0;
          if (k > 0) n += crossingsBetween(steps[k - 1], new Map([...indexOf(orders2[k - 1]), ...idx]));
          if (k < steps.length) n += crossingsBetween(steps[k], new Map([...idx, ...indexOf(orders2[k + 1])]));
          for (let i = 1; i < o.length; i++) if (hintOf(o[i - 1]) > hintOf(o[i]) + 1) n += 0.9;
          return n;
        };
        let now = local(order);
        for (let i = 1; i < order.length && now > 0; i++) {
          [order[i - 1], order[i]] = [order[i], order[i - 1]];
          const then = local(order);
          if (then < now - 1e-9) {
            now = then;
            better = true;
          } else [order[i - 1], order[i]] = [order[i], order[i - 1]];
        }
      });
    }
  };
  const starts = [layers, layers.map((o) => sortBy(o, hintOf)), layers.map((o) => [...o].reverse())];
  for (const start of starts) {
    if (best?.cost === 0) break;
    const orders2 = start.map((o) => [...o]);
    consider(orders2);
    for (let round = 0; round < ORDER_ROUNDS && best.cost > 0; round++) {
      for (let k = 1; k < orders2.length; k++) orders2[k] = sortBy(orders2[k], barycenters(k, orders2[k - 1], "before"));
      for (let k = orders2.length - 2; k >= 0; k--) orders2[k] = sortBy(orders2[k], barycenters(k, orders2[k + 1], "after"));
      if (round % 3 === 2 || round === 0) swapNeighbours(orders2);
      consider(orders2);
    }
  }
  const orders = best.orders;
  const across = /* @__PURE__ */ new Map();
  const apart = orders.map((order) => order.slice(1).map((id, i) => {
    const lanes = !byId.has(order[i]) + !byId.has(id);
    return (sizeOf(order[i]) + sizeOf(id)) / 2 + [gaps.across, LANE, LANE * 0.7][lanes];
  }));
  orders.forEach((order, k) => {
    const total = apart[k].reduce((s, v) => s + v, 0);
    spread(order.map(() => 0), order.map(() => 1), apart[k]).forEach((v, i) => across.set(order[i], v));
    if (order.length === 1) across.set(order[0], 0 * total);
  });
  const pull = (k, sides) => {
    const sums = new Map(orders[k].map((id) => [id, [across.get(id) * 0.05, 0.05]]));
    const add = (id, at2, weight) => {
      const s = sums.get(id);
      s[0] += at2 * weight;
      s[1] += weight;
    };
    if (sides !== "after" && k > 0) for (const s of steps[k - 1]) add(s.b, across.get(s.a) + s.oa - s.ob, s.weight);
    if (sides !== "before" && k < steps.length) for (const s of steps[k]) add(s.a, across.get(s.b) + s.ob - s.oa, s.weight);
    const list = orders[k].map((id) => sums.get(id));
    spread(list.map((s) => s[0] / s[1]), list.map((s) => s[1]), apart[k]).forEach((v, i) => across.set(orders[k][i], v));
  };
  for (let round = 0; round < ALIGN_ROUNDS; round++) {
    const sides = round < ALIGN_ROUNDS - 3;
    for (let k = 1; k < orders.length; k++) pull(k, sides ? "before" : "both");
    for (let k = orders.length - 2; k >= 0; k--) pull(k, sides ? "after" : "both");
  }
  const spans = [];
  let at = 0;
  orders.forEach((order, k) => {
    const real = order.filter((id) => byId.has(id));
    const deep = Math.max(0, ...real.map((id) => byId.get(id).along));
    const edges = real.flatMap((id) => [across.get(id) - sizeOf(id) / 2, across.get(id) + sizeOf(id) / 2]);
    const turning = (steps[k] || []).filter((s) => Math.abs(across.get(s.a) + s.oa - across.get(s.b) - s.ob) > 8).length;
    spans.push({ ids: real, start: at, end: at + deep, low: Math.min(...edges), high: Math.max(...edges) });
    at += deep + gaps.along + Math.min(90, Math.max(0, turning - 3) * 11);
  });
  const mayCut = (k) => steps[k].filter((s) => !s.back).length <= 1 && steps[k].filter((s) => s.back).length <= 1;
  return wrapRows(spans, mayCut, links, across, gaps.vertical);
}
function wrapRows(spans, mayCut, links, across, vertical) {
  const [long, wide] = vertical ? [SCREEN.height, SCREEN.width] : [SCREEN.width, SCREEN.height];
  const lengthOf = (row) => row.at(-1).end - row[0].start;
  const depthOf = (row) => Math.max(...row.map((s) => s.high)) - Math.min(...row.map((s) => s.low));
  const zoomOf = (rows2) => Math.min(1, long / Math.max(...rows2.map(lengthOf)), wide / (rows2.reduce((sum, r) => sum + depthOf(r) + ROW_GAP, 0) - ROW_GAP));
  const fill = (limit) => {
    const rows2 = [[]];
    spans.forEach((span, k) => {
      const row = rows2.at(-1);
      if (row.length > 0 && span.end - row[0].start > limit) {
        let cut = row.length;
        while (cut > 0 && !mayCut(k - 1 - (row.length - cut))) cut--;
        if (cut > 0) rows2.push(row.splice(cut));
      }
      rows2.at(-1).push(span);
    });
    return rows2;
  };
  let rows = [spans];
  if (zoomOf(rows) < READABLE) {
    const limits = new Set(spans.flatMap((a, i) => spans.slice(i).map((b) => b.end - a.start)));
    for (const limit of [...limits].sort((a, b) => b - a)) {
      const next = fill(limit);
      if (zoomOf(next) > zoomOf(rows) * 1.12) rows = next;
    }
  }
  const place = /* @__PURE__ */ new Map();
  const longest = Math.max(...rows.map(lengthOf));
  const rowOf = new Map(rows.flatMap((row, r) => row.flatMap((s) => s.ids.map((id) => [id, r]))));
  const shift = rows.map(() => 0);
  const alongOf = new Map(spans.flatMap((s) => s.ids.map((id) => [id, (s.start + s.end) / 2 - rows[rowOf.get(id)][0].start])));
  for (let pass = 0; pass < 2 && rows.length > 1; pass++) {
    rows.forEach((row, r) => {
      const room = longest - lengthOf(row);
      const wanted = [];
      for (const l of links) {
        const [a, b] = [rowOf.get(l.f), rowOf.get(l.t)];
        if (a === b || a !== r && b !== r) continue;
        const [f, t] = [alongOf.get(l.f) + l.af + shift[a], alongOf.get(l.t) + l.at + shift[b]];
        wanted.push(shift[r] + (a === r ? t - f : f - t));
      }
      const off = (v) => wanted.reduce((sum, w) => sum + Math.abs(w - v), 0);
      shift[r] = [0, ...wanted.map((w) => Math.max(0, Math.min(room, w)))].reduce((best, v) => off(v) < off(best) - 1 ? v : best);
    });
  }
  let down = 0;
  rows.forEach((row, r) => {
    const low = Math.min(...row.map((s) => s.low));
    for (const s of row) for (const id of s.ids) place.set(id, { along: alongOf.get(id) + shift[r], across: across.get(id) - (rows.length > 1 ? low - down : 0) });
    down += depthOf(row) + ROW_GAP;
  });
  return place;
}
function groupsOf(units, links) {
  const parent = new Map(units.map((u) => [u.id, u.id]));
  const root = (id) => parent.get(id) === id ? id : root(parent.get(id));
  for (const l of links) parent.set(root(l.f), root(l.t));
  const groups = /* @__PURE__ */ new Map();
  for (const u of units) groups.set(root(u.id), [...groups.get(root(u.id)) || [], u]);
  return [...groups.values()];
}
function arrangeGraph({ nodes, links, zones = [], vertical = false, pad, gaps: space }) {
  const gaps = { ...space, vertical };
  const size = new Map(nodes.map((n) => [n.id, n]));
  const outer = links.filter(([f, t]) => f !== t && size.has(f) && size.has(t));
  function layOut(ids, zoneList, hints, isZone) {
    const inside = new Set(ids);
    const claimed = /* @__PURE__ */ new Map();
    const blocks = [];
    for (const zone of [...zoneList].sort((a, b) => b.length - a.length)) {
      const members = zone.filter((id) => inside.has(id) && !claimed.has(id));
      if (members.length === 0 || isZone && members.length === ids.length) continue;
      const block = { id: `zone:${blocks.length}`, members, inner: zoneList.filter((z) => z !== zone && z.length < zone.length && z.every((id) => zone.includes(id))) };
      for (const id of members) claimed.set(id, block);
      blocks.push(block);
    }
    const arrange = (block) => {
      block.box = layOut(block.members, block.inner, block.hints || /* @__PURE__ */ new Map(), true);
      block.width = block.box.width + pad.x * 2;
      block.height = block.box.height + pad.top + pad.bottom;
    };
    const order = new Map(ids.map((id, i) => [id, i]));
    for (const block of blocks) {
      const mine = new Set(block.members);
      block.hints = /* @__PURE__ */ new Map();
      for (const id of block.members) {
        const far = outer.flatMap(([f, t]) => f === id ? [t] : t === id ? [f] : []).filter((o) => !mine.has(o) && order.has(o)).map((o) => order.get(o));
        if (far.length > 0) block.hints.set(id, far.reduce((sum, i) => sum + i, 0) / far.length);
      }
      arrange(block);
    }
    const unitOf = (id) => claimed.get(id)?.id ?? id;
    const local = outer.filter(([f, t]) => inside.has(f) && inside.has(t) && unitOf(f) !== unitOf(t));
    const middle = (id) => {
      const n = size.get(id);
      const block = claimed.get(id);
      if (!block) return 0;
      const at2 = block.box.at.get(id);
      return vertical ? pad.x + at2.x + n.width / 2 - block.width / 2 : pad.top + at2.y + n.height / 2 - block.height / 2;
    };
    const middleAlong = (id) => {
      const n = size.get(id);
      const block = claimed.get(id);
      if (!block) return 0;
      const at2 = block.box.at.get(id);
      return vertical ? pad.top + at2.y + n.height / 2 - block.height / 2 : pad.x + at2.x + n.width / 2 - block.width / 2;
    };
    let result = null;
    let best = null;
    for (let round = 0; round < (blocks.length > 0 ? 2 + Math.min(6, blocks.length * 2) : 1); round++) {
      const units = [];
      for (const id of ids) {
        const u = claimed.get(id) || { ...size.get(id) };
        if (units.some((x) => x.id === u.id)) continue;
        const own = (u.members || [id]).map((m) => hints.get(m)).filter((h) => h !== void 0);
        units.push({
          id: u.id,
          width: u.width,
          height: u.height,
          along: vertical ? u.height : u.width,
          across: vertical ? u.width : u.height,
          hint: own.length > 0 ? own.reduce((s, h) => s + h, 0) / own.length : void 0
        });
      }
      result = placeUnits(units, local.map(([f, t]) => ({ f: unitOf(f), t: unitOf(t), pf: middle(f), pt: middle(t), af: middleAlong(f), at: middleAlong(t) })), isZone);
      if (blocks.length === 0) break;
      const acrossOf = (id) => {
        const u = result.at.get(unitOf(id));
        const n = claimed.get(id) || size.get(id);
        return (vertical ? u.x + n.width / 2 : u.y + n.height / 2) + middle(id);
      };
      const ends = local.map(([f, t]) => [acrossOf(f), acrossOf(t), unitOf(f), unitOf(t)]);
      let detours = ends.reduce((sum, [f, t]) => sum + Math.abs(f - t), 0);
      ends.forEach((l, i) => {
        for (const o of ends.slice(i + 1)) if (l[2] === o[2] && l[3] === o[3] && (l[0] - o[0]) * (l[1] - o[1]) < 0) detours += 300;
      });
      if (!best || detours < best.detours - 1) best = { detours, result, boxes: blocks.map((b) => ({ box: b.box, width: b.width, height: b.height })) };
      const turn2 = round < 2 ? blocks : [blocks.at(-1 - (round - 2) % blocks.length)];
      for (const block of turn2) {
        const sums = /* @__PURE__ */ new Map();
        for (const [f, t] of local) {
          for (const [me, other] of [[f, t], [t, f]]) {
            if (claimed.get(me) !== block) continue;
            const s = sums.get(me) || [0, 0];
            sums.set(me, [s[0] + acrossOf(other), s[1] + 1]);
          }
        }
        block.hints = new Map([...sums].map(([id, [sum, n]]) => [id, sum / n]));
      }
      for (const block of turn2) arrange(block);
    }
    if (best) {
      result = best.result;
      blocks.forEach((block, i) => Object.assign(block, best.boxes[i]));
    }
    const at = /* @__PURE__ */ new Map();
    for (const id of ids) {
      const block = claimed.get(id);
      const u = result.at.get(unitOf(id));
      if (!block) at.set(id, u);
      else {
        const inner = block.box.at.get(id);
        at.set(id, { x: u.x + pad.x + inner.x, y: u.y + pad.top + inner.y });
      }
    }
    return { width: result.width, height: result.height, at };
  }
  function placeUnits(units, unitLinks, isZone) {
    const groups = groupsOf(units, unitLinks);
    const parts = [];
    const single = groups.filter((g) => g.length === 1).map((g) => g[0]);
    const linked = groups.filter((g) => g.length > 1);
    const boxesOf = (list, place) => list.map((u) => {
      const p = place.get(u.id);
      const [cx, cy] = vertical ? [p.across, p.along] : [p.along, p.across];
      return { id: u.id, x: cx - u.width / 2, y: cy - u.height / 2, width: u.width, height: u.height };
    });
    for (const g of linked) {
      const mine = new Set(g.map((u) => u.id));
      parts.push(boxesOf(g, placeLinked(g, unitLinks.filter((l) => mine.has(l.f)), gaps)));
    }
    const outward = isZone && single.some((u) => u.hint !== void 0);
    if (outward) single.sort((a, b) => (a.hint ?? 0) - (b.hint ?? 0));
    const rowLength = outward ? 1 : ROW_MAX;
    const rows = [];
    for (let i = 0; i < single.length; i += rowLength) {
      let at2 = 0;
      const row = single.slice(i, i + rowLength);
      const horizontal = !vertical || !isZone && linked.length > 0;
      const place = new Map(row.map((u) => {
        const length = horizontal ? u.width : u.height;
        const p = at2 + length / 2;
        at2 += length + (outward ? gaps.across : 48);
        return [u.id, horizontal === !vertical ? { along: p, across: 0 } : { along: 0, across: p }];
      }));
      rows.push(boxesOf(row, place));
    }
    const at = /* @__PURE__ */ new Map();
    let edge = 0;
    const all = [];
    const add = (boxes, below, gap) => {
      const [minX, minY] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))];
      const [maxX, maxY] = [Math.max(...boxes.map((b) => b.x + b.width)), Math.max(...boxes.map((b) => b.y + b.height))];
      const start = all.length === 0 ? 0 : edge + gap;
      const [dx, dy] = below ? [-minX, start - minY] : [start - minX, -minY];
      for (const b of boxes) all.push({ ...b, x: b.x + dx, y: b.y + dy });
      edge = start + (below ? maxY - minY : maxX - minX);
    };
    for (const p of parts) add(p, !vertical, isZone ? gaps.across : 96);
    if (parts.length > 0 && vertical && rows.length > 0 && !isZone) edge = Math.max(...all.map((b) => b.y + b.height));
    const mainWidth = all.length > 0 ? Math.max(...all.map((b) => b.x + b.width)) : 0;
    for (const r of rows) {
      const strip = !isZone && parts.length > 0;
      const from = all.length;
      add(r, strip || !vertical, strip ? 72 : gaps.across);
      if (!strip) continue;
      const shift = (mainWidth - Math.max(...all.slice(from).map((b) => b.x + b.width))) / 2;
      for (const b of all.slice(from)) b.x += shift;
    }
    const left = Math.min(...all.map((b) => b.x));
    for (const b of all) at.set(b.id, { x: b.x - left, y: b.y });
    return { at, width: Math.max(...all.map((b) => b.x + b.width)) - left, height: Math.max(...all.map((b) => b.y + b.height)) };
  }
  if (nodes.length === 0) return /* @__PURE__ */ new Map();
  return layOut(nodes.map((n) => n.id), zones, /* @__PURE__ */ new Map(), false).at;
}

// src/diagram-engine.mjs
var VALID_NODE_TYPES = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
var ZONE_PAD = { x: 28, top: 32, bottom: 20 };
function isBoxElement(el) {
  return Boolean(el && VALID_NODE_TYPES.has(el.type));
}
function toIdSet(raw) {
  return raw instanceof Set ? raw : new Set(raw || []);
}
function inferDirection(nodes, arrows = []) {
  if (nodes.length < 2) return "LR";
  if (arrows.length > 0) {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    let sumDx = 0;
    let sumDy = 0;
    let right = 0;
    let down = 0;
    let count = 0;
    const step = (d) => Math.max(-200, Math.min(200, d));
    for (const a of arrows) {
      const f = nodeMap.get(a.startBinding?.elementId);
      const t = nodeMap.get(a.endBinding?.elementId);
      if (!f || !t || f.id === t.id) continue;
      const dx = t.x + (t.width || 160) / 2 - (f.x + (f.width || 160) / 2);
      const dy = t.y + (t.height || 70) / 2 - (f.y + (f.height || 70) / 2);
      right += step(dx);
      down += step(dy);
      sumDx += Math.abs(dx);
      sumDy += Math.abs(dy);
      count++;
    }
    if (Math.max(right, down) > 40) return down > right ? "TB" : "LR";
    if (count > 0 && (sumDx > 10 || sumDy > 10)) {
      return sumDy > sumDx ? "TB" : "LR";
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x + (n.width || 160));
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y + (n.height || 70));
  }
  return maxY - minY > (maxX - minX) * 1.15 ? "TB" : "LR";
}
function layoutDiagramTopology(elements, opts = {}) {
  const scope = opts.targetNodeIds ? toIdSet(opts.targetNodeIds) : null;
  const nodes = elements.filter((e) => isBoxElement(e) && (!scope || scope.has(e.id)));
  if (nodes.length === 0) return /* @__PURE__ */ new Map();
  const arrows = elements.filter((e) => e && e.type === "arrow");
  const zones = elements.filter((e) => e && e.type === "zone" && Array.isArray(e.memberIds)).map((z) => z.memberIds);
  const vertical = (opts.direction === "TB" || opts.direction === "LR" ? opts.direction : inferDirection(nodes, arrows)) === "TB";
  const links = arrows.map((a) => [a.startBinding?.elementId, a.endBinding?.elementId]).filter(([f, t]) => f && t);
  const roomy = zones.length > 0;
  const at = arrangeGraph({
    nodes: nodes.map((n) => ({ id: n.id, width: n.width || 160, height: n.height || 70 })),
    links,
    zones,
    vertical,
    pad: ZONE_PAD,
    gaps: vertical ? { along: roomy ? 108 : 92, across: roomy ? 92 : 72 } : { along: roomy ? 128 : 110, across: roomy ? 78 : 64 }
  });
  const middle = (list, axis, size, fallback) => list.reduce((sum, n) => sum + n[axis] + (n[size] || fallback) / 2, 0) / list.length;
  const placed = scope ? nodes.filter((n) => n.x !== 0 || n.y !== 0) : [];
  const spots = nodes.map((n) => ({ ...at.get(n.id), width: n.width || 160, height: n.height || 70 }));
  const extent = (axis, size) => (Math.min(...spots.map((p) => p[axis])) + Math.max(...spots.map((p) => p[axis] + p[size]))) / 2;
  const start = (axis, usual) => (placed.length > 0 ? Math.min(...placed.map((n) => n[axis])) : usual) - Math.min(...spots.map((p) => p[axis]));
  const dx = vertical ? (placed.length > 0 ? middle(placed, "x", "width", 160) : 480) - extent("x", "width") : start("x", 80);
  const dy = vertical ? start("y", 72) : (placed.length > 0 ? middle(placed, "y", "height", 70) : 280) - extent("y", "height");
  nodes.forEach((n, i) => {
    n.x = Math.round(spots[i].x + dx);
    n.y = Math.round(spots[i].y + dy);
  });
  return layersOf(nodes.map((n) => n.id), links);
}

// client/board-ops.mjs
var routeKey = (g) => g?.samples ? g.samples.filter((_, i) => i % 3 === 0).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" ") : "";
function measure(elements, geometriesOf, quick = false) {
  const paths = geometriesOf(elements, { quick });
  const routes = {};
  for (const [id, g] of paths) {
    if (g) routes[id] = { outSide: g.outSide, inSide: g.inSide, key: routeKey(g), turns: g.route?.length || 0, len: g.totalLen || 0 };
  }
  return { routes, ...boardIssues(elements, (el) => paths.get(el.id)) };
}
function layout(elements, direction, ids) {
  layoutDiagramTopology(elements, { direction, ...ids ? { targetNodeIds: ids } : {} });
  return Object.fromEntries(elements.filter((e) => e.width && e.type !== "arrow" && e.type !== "zone").map((e) => [e.id, [e.x, e.y]]));
}
function createBoardOps({ getBridge: getBridge2, guide: guide2, say }) {
  let seen = null;
  const board = () => {
    const bridge = getBridge2();
    if (!bridge?.isReady()) throw new Error("Canvas not ready");
    return bridge;
  };
  return {
    state() {
      const b = board();
      const elements = b.getElements();
      seen = JSON.stringify(elements);
      return {
        elements,
        measured: measure(elements, b.geometriesOf),
        selected: b.getSelectedIds(),
        pointer: b.getPointerId(),
        studio: b.getStudioState(),
        tour: { active: guide2.active, paused: guide2.paused, hasVideo: guide2.hasVideo() }
      };
    },
    measure: ({ elements, quick }) => measure(elements, board().geometriesOf, quick),
    layout: ({ elements, direction, ids }) => layout(elements, direction, ids),
    /** False when someone changed the board since the agent read it: its edit would undo theirs. */
    apply({ elements, options, force }) {
      const b = board();
      if (!force && JSON.stringify(b.getElements()) !== seen) return false;
      return b.setElements(elements, options);
    },
    control: ({ settings, options }) => board().controlStudio(settings, options),
    tidy: ({ options }) => board().tidy(options),
    pulse: ({ ids, reason }) => board().pulseNodes(ids, reason),
    say: ({ text }) => say(text),
    tour_begin: ({ stops }) => guide2.begin(stops),
    tour_resume: () => guide2.resume(),
    tour_want_video: () => guide2.wantVideo(),
    tour_save_video: () => guide2.saveVideo()
  };
}

// client/live-link.mjs
var NO_SERVER = "No answer from the Talkboard server. Is it still running?";
function openLink({ path = "/ws/live", audio, mic, element, hello, ops: ops2, on }) {
  let socket = null;
  let closing = false;
  const send = (message) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(message instanceof ArrayBuffer ? message : JSON.stringify(message));
  };
  async function answer({ id, op, args }) {
    try {
      send({ type: "reply", id, value: await ops2[op](args) ?? null });
    } catch (err) {
      console.error(`[talkboard] ${op}:`, err);
      send({ type: "reply", id, error: err?.message || "The canvas failed" });
    }
  }
  function createSpeaker() {
    const speaker = new AudioWorkletNode(audio, "speaker", { numberOfInputs: 0, outputChannelCount: [1] });
    const out = audio.createMediaStreamDestination();
    speaker.connect(out);
    element.srcObject = out.stream;
    element.play().catch(() => {
    });
    return speaker.port;
  }
  function listenToMic() {
    const recorder = new AudioWorkletNode(audio, "mic", { outputChannelCount: [1] });
    recorder.port.onmessage = ({ data }) => send(data);
    audio.createMediaStreamSource(mic).connect(recorder);
    recorder.connect(audio.destination);
  }
  async function open() {
    await audio.audioWorklet.addModule("/audio-worklet.js").catch(() => {
      throw new Error(NO_SERVER);
    });
    if (closing) return;
    const speaker = createSpeaker();
    let rate = 24e3;
    let live = false;
    let problem = "";
    socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`);
    socket.binaryType = "arraybuffer";
    await new Promise((resolve, reject) => {
      const heard = {
        call: answer,
        event({ event }) {
          if (event.event_type === "output.interrupted") speaker.postMessage({ flush: true });
          if (event.event_type === "output.audio.start") rate = Number(/rate=(\d+)/.exec(event.mime_type)?.[1]) || rate;
          on.event(event);
        },
        tool_done: (msg) => on.toolDone(msg.drew),
        reconnecting: (msg) => on.reconnecting(msg.on),
        error(msg) {
          problem = msg.message;
          socket.close();
        },
        live() {
          live = true;
          listenToMic();
          resolve();
        }
      };
      socket.onopen = () => send({ type: "start", ...hello });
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
        else on.closed(problem || (code === 1e3 ? "" : NO_SERVER));
      };
    });
  }
  return {
    ready: open(),
    send,
    close() {
      closing = true;
      send({ type: "stop" });
      socket?.close();
    }
  };
}

// client/voice-meter.mjs
var BARS = 5;
var LEVEL_EVERY_MS = 100;
function listen(ctx, stream, samples = 512) {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = samples;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += v * v;
    return Math.sqrt(sum / data.length);
  };
}
function createVoiceMeter(canvas) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let audio = null;
  let frame = null;
  let levelTimer = null;
  function paint(state2, level, ms) {
    const ratio = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const c = canvas.getContext("2d");
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);
    c.strokeStyle = c.fillStyle = getComputedStyle(canvas).color;
    c.lineCap = c.lineJoin = "round";
    const t = calm.matches ? 0 : ms / 1e3;
    const mid = h / 2;
    if (state2 === "thinking" || state2 === "reconnecting") {
      for (let i = 0; i < 3; i++) {
        const lift = calm.matches ? 0 : Math.max(0, Math.sin(t * 6 - i * 0.9));
        c.globalAlpha = 0.45 + 0.55 * lift;
        c.beginPath();
        c.arc(w / 2 + (i - 1) * 10, mid - lift * 5, 3.2, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
      return;
    }
    if (state2 === "drawing") {
      c.lineWidth = 2.6;
      c.beginPath();
      const reach = calm.matches ? 1 : t * 1.5 % 1.35;
      for (let i = 0; i <= 40 && i / 40 <= reach; i++) {
        const k = i / 40;
        const x = 4 + k * (w - 8);
        const y = mid + Math.sin(k * Math.PI * 5) * 7 * (1 - k * 0.45);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
      return;
    }
    c.lineWidth = 3.6;
    for (let i = 0; i < BARS; i++) {
      const shape = 1 - Math.abs(i - 2) * 0.24;
      const wobble = calm.matches ? 1 : 0.75 + 0.25 * Math.sin(t * 9 + i * 1.7);
      const tall = state2 === "muted" ? 0 : Math.min(1, level * 7) * (h / 2 - 3) * shape * wobble;
      const x = w / 2 + (i - 2) * 7;
      c.beginPath();
      c.moveTo(x, mid - Math.max(0.6, tall));
      c.lineTo(x, mid + Math.max(0.6, tall));
      c.stroke();
    }
  }
  return {
    /** speaker: returns Gemini's audio stream once it exists. onLevel and onSpeaker get the loudness of
     *  the microphone and of Gemini's voice ten times a second. */
    start({ mic, speaker, state: state2, onLevel, onSpeaker = () => {
    } }) {
      this.stop();
      let micLevel = () => 0;
      let speakerLevel = null;
      let speakerWide = null;
      try {
        audio = new (window.AudioContext || window.webkitAudioContext)();
        audio.resume?.().catch(() => {
        });
        micLevel = listen(audio, mic);
        const wide = listen(audio, mic, 8192);
        levelTimer = setInterval(() => {
          onLevel(wide());
          const stream = speakerWide ? null : speaker?.();
          if (stream?.getAudioTracks?.().length) {
            try {
              speakerWide = listen(audio, stream, 8192);
            } catch {
            }
          }
          onSpeaker(speakerWide ? speakerWide() : 0);
        }, LEVEL_EVERY_MS);
      } catch {
      }
      let smooth = 0;
      const loop = (ms) => {
        frame = requestAnimationFrame(loop);
        const heard = micLevel();
        const now = state2();
        let level = heard;
        if (now === "talking") {
          const stream = speakerLevel ? null : speaker?.();
          if (audio && stream?.getAudioTracks?.().length) {
            try {
              speakerLevel = listen(audio, stream);
            } catch {
              speakerLevel = () => 0.05;
            }
          }
          level = speakerLevel ? speakerLevel() : 0.05;
        }
        smooth = Math.max(level, smooth * 0.86);
        paint(now, smooth, ms);
      };
      frame = requestAnimationFrame(loop);
    },
    stop() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      clearInterval(levelTimer);
      audio?.close().catch(() => {
      });
      audio = null;
    }
  };
}

// src/tour.mjs
var LET_SOUND_END_MS = 120;
var SOUND_LIMIT_MS = 1500;
var NO_ANSWER_MS = 7e3;
var COUGH_MS = 2500;
var NOISE_LIMIT_MS = 2e4;
function createTour({ send, visit, hasBox, onPause, onDone, now = () => performance.now() }) {
  let stops = [];
  let i = 0;
  let mode = "off";
  let askedAt = 0;
  let answered = false;
  let silentStops = 0;
  let leaving = null;
  let user = null;
  let utterances = /* @__PURE__ */ new Set();
  const ask = () => {
    askedAt = now();
    answered = false;
    return i;
  };
  const nextStop = (from) => {
    let n = from;
    while (n < stops.length && !hasBox(stops[n].id)) n++;
    return n;
  };
  const begin = (at) => {
    i = at;
    mode = "on";
    silentStops = 0;
    leaving = user = null;
    utterances = /* @__PURE__ */ new Set();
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
    if (mode !== "on") return;
    mode = "paused";
    leaving = user = null;
    onPause();
  };
  return {
    get active() {
      return mode === "on";
    },
    get paused() {
      return mode === "paused";
    },
    position: () => mode === "off" || stops.length === 0 ? null : { at: i + 1, of: stops.length, name: stops[i].name },
    /** Starts at the first stop and returns its number, for the agent to ask about. */
    begin(list) {
      stops = list;
      return begin(0);
    },
    /** Goes on with the sentence that was cut off, or returns null when there is nothing to continue. */
    resume() {
      const at = mode === "paused" ? nextStop(i) : stops.length;
      return at < stops.length ? begin(at) : null;
    },
    pause,
    stop() {
      mode = "off";
      leaving = user = null;
    },
    event(ev) {
      if (mode !== "on") return;
      const type = ev?.event_type;
      if (type === "output.transcript.start" && ev.source === "user") {
        user = { since: now(), heardAt: now(), cut: user?.cut || false };
        utterances.add(ev.transcript_id);
      } else if (type === "output.interrupted") {
        user = { since: user?.since ?? now(), heardAt: now(), cut: true };
      } else if (type === "output.transcript.delta" && utterances.has(ev.transcript_id) && String(ev.text || "").trim()) {
        pause();
      } else if (type === "output.audio.start") {
        answered = true;
        silentStops = 0;
      } else if (type === "interaction.status_update" && ev.status === "idle" && answered && !user) {
        leave();
      } else if (type === "interaction.status_update" && ev.status === "idle" && user) {
        user.idle = true;
      }
    },
    /** The microphone picks up sound. */
    heardSomething() {
      if (user) user.heardAt = now();
    },
    tick({ quiet = true } = {}) {
      if (mode !== "on") return;
      if (user) {
        if (now() - user.heardAt < COUGH_MS && now() - user.since < NOISE_LIMIT_MS) return;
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
          mode = "off";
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

// client/tour-guide.mjs
var QUIET_FOR_MS = 200;
var SPEAKER_LEVEL = 0.01;
var MIC_LEVEL = 0.02;
var SAME_REQUEST_MS = 6e3;
var HINT_MS = 3e4;
var LAST_SHOT_MS = 1500;
function createTourGuide({ getBridge: getBridge2, send, film, say, now = () => performance.now(), later = setTimeout, cancel = clearTimeout }) {
  let wanted = false;
  let filming = false;
  let label = "";
  let loudAt = 0;
  let savedAt = -Infinity;
  let brokeOffAt = 0;
  let ending = null;
  let run = 0;
  const save = () => {
    wanted = false;
    if (now() - savedAt < SAME_REQUEST_MS) return true;
    if (!film.save()) return false;
    savedAt = now();
    say("Saved the walkthrough video");
    return true;
  };
  const dropFilm = () => {
    run++;
    cancel(ending);
    ending = null;
    filming = false;
    savedAt = -Infinity;
    film.discard();
  };
  const tour = createTour({
    now,
    send,
    hasBox: (id) => Boolean(getBridge2()?.getElements().some((e) => e.id === id)),
    visit(stop) {
      const { at, of } = tour.position();
      label = `${at} of ${of}`;
      getBridge2()?.tourVisit?.(stop.id, stop.arrows);
    },
    onPause() {
      brokeOffAt = now();
      label = "";
      getBridge2()?.tourEnd?.({ fit: false });
      film.pause();
    },
    onDone() {
      brokeOffAt = now();
      label = "";
      getBridge2()?.tourEnd?.();
      if (!filming) return;
      const mine = run;
      ending = later(async () => {
        ending = null;
        const ok = await film.finish();
        if (mine !== run) return;
        filming = false;
        if (!wanted) return;
        wanted = false;
        if (!ok || !save()) say("Could not make the video");
      }, LAST_SHOT_MS);
    }
  });
  return {
    get active() {
      return tour.active;
    },
    get paused() {
      return tour.paused;
    },
    /** "2 of 7" while a tour runs. */
    get label() {
      return label;
    },
    /** What to say next, for a while after a tour stops. */
    hint() {
      if (now() - brokeOffAt > HINT_MS) return "";
      if (tour.paused) return "Say \u201Cgo on\u201D to continue";
      return this.hasVideo() && savedAt === -Infinity ? "Say \u201Csave that as a video\u201D" : "";
    },
    /** True from the end of a tour until the board changes. */
    hasVideo: () => !tour.active && !tour.paused && (film.ready || filming),
    begin(stops) {
      dropFilm();
      wanted = false;
      filming = film.start();
      return tour.begin(stops);
    },
    resume() {
      const at = tour.resume();
      if (at !== null) film.resume();
      return at;
    },
    /** Save the film when this tour ends. False when this browser cannot film. */
    wantVideo() {
      wanted = filming;
      return filming;
    },
    /** True when it is saved now, false when it saves itself after the last second is filmed. */
    saveVideo() {
      if (film.ready) return save();
      wanted = true;
      return false;
    },
    /** Someone touched the board. */
    touched: () => tour.pause(),
    /** The board is different now, so a finished film no longer shows it. */
    boardChanged() {
      if (!tour.active && !tour.paused && (film.ready || filming) && !wanted) dropFilm();
    },
    event: (ev) => tour.event(ev),
    /** Loudness of Gemini's voice as it leaves the speaker. */
    speakerLevel(rms) {
      if (rms > SPEAKER_LEVEL) loudAt = now();
    },
    /** Loudness of the microphone. */
    micLevel(rms) {
      if (rms > MIC_LEVEL) tour.heardSomething();
    },
    tick: () => tour.tick({ quiet: now() - loudAt >= QUIET_FOR_MS }),
    /** The call ended. */
    stop() {
      if (tour.active) getBridge2()?.tourEnd?.();
      tour.stop();
      label = "";
      if (!(wanted && ending)) dropFilm();
    }
  };
}

// client/tour-recorder.mjs
var FPS = 30;
var VIDEO_BITS = 6e6;
var FORMATS = [
  { type: "video/mp4;codecs=avc1.640028,mp4a.40.2", extension: "mp4" },
  { type: "video/webm;codecs=vp9,opus", extension: "webm" },
  { type: "video/webm", extension: "webm" },
  { type: "video/mp4", extension: "mp4" }
];
function frameSize(w, h) {
  const k = Math.min(1, 1920 / Math.max(w, h), 1080 / Math.min(w, h));
  const even = (v) => 2 * Math.round(v * k / 2);
  return { width: even(w), height: even(h) };
}
function wrapCaption(text, measure2, maxWidth) {
  const lines = [];
  for (const word of String(text || "").split(/\s+/).filter(Boolean)) {
    const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
    if (lines.length > 0 && measure2(longer) <= maxWidth) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines.slice(-2);
}
function createTourRecorder({ canvases, speaker, caption }) {
  let film = null;
  let video = null;
  function paint() {
    const { canvas, ctx } = film;
    const { layers, background, dark } = canvases();
    const { width: w, height: h } = canvas;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    for (const layer of layers) if (layer?.width) ctx.drawImage(layer, 0, 0, w, h);
    const size = Math.round(Math.min(w, h) * 0.034);
    ctx.font = `600 ${size}px -apple-system, "Segoe UI", sans-serif`;
    const lines = wrapCaption(caption(), (s) => ctx.measureText(s).width, Math.min(w * 0.86, size * 32));
    if (lines.length === 0) return;
    const wide = Math.max(...lines.map((l) => ctx.measureText(l).width)) + size * 1.6;
    const tall = lines.length * size * 1.35 + size * 0.9;
    const top = h - tall - size * 0.9;
    ctx.fillStyle = dark ? "rgba(244, 244, 245, 0.92)" : "rgba(23, 23, 23, 0.86)";
    ctx.beginPath();
    ctx.roundRect((w - wide) / 2, top, wide, tall, size * 0.6);
    ctx.fill();
    ctx.fillStyle = dark ? "#09090b" : "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => ctx.fillText(line, w / 2, top + size * 0.45 + size * 1.35 * (i + 0.5)));
  }
  function roll() {
    clearInterval(film.timer);
    film.timer = setInterval(paint, 1e3 / FPS);
  }
  function record([format, ...others]) {
    const chunks = [];
    const mine = film;
    const recorder = new MediaRecorder(film.stream, { mimeType: format.type, videoBitsPerSecond: VIDEO_BITS });
    Object.assign(film, { recorder, chunks, format });
    recorder.ondataavailable = (e) => e.data?.size && chunks.push(e.data);
    recorder.onerror = (e) => {
      if (film !== mine || chunks.length > 0) return;
      console.warn(`[excaliflow-live] cannot film as ${format.type}:`, e.error?.message);
      if (others.length > 0) record(others);
      else release();
    };
    recorder.start(1e3);
  }
  function tapVoice(voice2, into) {
    for (const options of [{ sampleRate: 48e3 }, {}]) {
      into.audio = new AudioContext(options);
      try {
        const out = into.audio.createMediaStreamDestination();
        into.audio.createMediaStreamSource(voice2).connect(out);
        into.audio.resume().catch(() => {
        });
        return out.stream.getAudioTracks()[0];
      } catch (err) {
        into.audio.close().catch(() => {
        });
        if (!options.sampleRate) throw err;
      }
    }
  }
  function release() {
    if (!film) return;
    clearInterval(film.timer);
    for (const t of film.stream.getTracks()) t.stop();
    film.audio?.close().catch(() => {
    });
    film = null;
  }
  return {
    get ready() {
      return Boolean(video);
    },
    /** Never throws: a tour without a video is still a tour. */
    start() {
      this.discard();
      try {
        const formats = FORMATS.filter((f) => window.MediaRecorder?.isTypeSupported(f.type));
        const first = canvases().layers[0];
        if (formats.length === 0 || !first?.width) return false;
        const canvas = Object.assign(document.createElement("canvas"), frameSize(first.width, first.height));
        film = { canvas, ctx: canvas.getContext("2d"), stream: canvas.captureStream(FPS) };
        const voice2 = speaker();
        if (voice2?.getAudioTracks().length) film.stream.addTrack(tapVoice(voice2, film));
        paint();
        record(formats);
        roll();
        return true;
      } catch (err) {
        console.warn("[excaliflow-live] tour video unavailable:", err);
        release();
        return false;
      }
    },
    pause() {
      if (film?.recorder.state !== "recording") return;
      film.recorder.pause();
      clearInterval(film.timer);
    },
    resume() {
      if (film?.recorder.state !== "paused") return;
      film.recorder.resume();
      roll();
    },
    /** Ends the film and keeps it. Resolves to true when there is a video. */
    finish() {
      if (!film) return Promise.resolve(false);
      const { recorder, chunks, format } = film;
      return new Promise((resolve) => {
        const done = () => {
          if (chunks.length > 0) video = { blob: new Blob(chunks, { type: format.type.split(";")[0] }), extension: format.extension };
          release();
          resolve(Boolean(video));
        };
        if (recorder.state === "inactive") return done();
        recorder.onstop = done;
        recorder.stop();
      });
    },
    discard() {
      if (film) {
        film.recorder && (film.recorder.onstop = null);
        try {
          film.recorder?.stop();
        } catch {
        }
        release();
      }
      video = null;
    },
    /** Downloads the video once. */
    save() {
      if (!video) return false;
      const url = URL.createObjectURL(video.blob);
      Object.assign(document.createElement("a"), { href: url, download: `excaliflow-walkthrough.${video.extension}` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 6e4);
      return true;
    }
  };
}

// client/live-client.mjs
var NOTE_DEBOUNCE_MS = 200;
var VISION_DEBOUNCE_MS = 450;
var VISION_MIN_INTERVAL_MS = 1050;
var VISION_ANIM_RETRY_MS = 220;
var VISION_MAX_ANIM_RETRIES = 15;
var DOCK_GAP_PX = 14;
var DRAWING_FLASH_MS = 900;
var VOICE_PREF = "excaliflow_live_voice_enabled";
var SILENT_PREF = "talkboard_silent";
var WORKSPACE_STORAGE_KEY = "excaliflow_live_workspace_v1";
var LEGACY_BOARD_STORAGE_KEY = "excaliflow_live_board_v1";
var els = {
  canvasFrame: document.getElementById("canvasFrame"),
  apiKeyBanner: document.getElementById("apiKeyBanner"),
  dismissSetupBtn: document.getElementById("dismissSetupBtn"),
  errorBanner: document.getElementById("errorBanner"),
  errorBannerText: document.getElementById("errorBannerText"),
  dismissErrorBtn: document.getElementById("dismissErrorBtn"),
  emptyHint: document.getElementById("emptyHint"),
  helpBtn: document.getElementById("helpBtn"),
  closeHelpBtn: document.getElementById("closeHelpBtn"),
  helpPopover: document.getElementById("helpPopover"),
  voiceDock: document.getElementById("voiceDock"),
  voicePill: document.getElementById("voicePill"),
  talkBtn: document.getElementById("talkBtn"),
  talkBtnText: document.getElementById("talkBtnText"),
  talkDot: document.getElementById("talkDot"),
  micIcon: document.getElementById("micIcon"),
  liveControls: document.getElementById("liveControls"),
  voiceMeter: document.getElementById("voiceMeter"),
  voiceState: document.getElementById("voiceState"),
  captionLine: document.getElementById("captionLine"),
  captionText: document.getElementById("captionText"),
  sessionTimer: document.getElementById("sessionTimer"),
  muteBtn: document.getElementById("muteBtn"),
  muteOnIcon: document.getElementById("muteOnIcon"),
  muteOffIcon: document.getElementById("muteOffIcon"),
  speakBtn: document.getElementById("speakBtn"),
  endBtn: document.getElementById("endBtn"),
  remoteAudio: document.getElementById("remoteAudio")
};
var captions = createCaptions();
var voice = createVoiceState();
var captionLine = createCaptionLine();
var meter = createVoiceMeter(els.voiceMeter);
var state = {
  noteTimer: null,
  voiceEnabled: false,
  hasApiKey: false,
  excaliflowFound: true,
  elementCount: 0,
  sessionActive: false,
  sessionConnecting: false,
  sessionGen: 0,
  muted: false,
  startedAt: 0,
  timerInterval: null,
  barTimer: null,
  drawingTimer: null,
  penBusy: false,
  actionCount: 0,
  lastCaption: "",
  heard: null,
  visionTimer: null,
  persistTimer: null,
  lastVisionSentAt: 0,
  pendingAllowEmptyVision: false,
  micStream: null,
  audio: null,
  link: null,
  restoredFromStorage: false,
  savedBoard: "",
  // the board as this page last loaded or saved it
  saveFailed: false
};
function getBridge() {
  try {
    return els.canvasFrame?.contentWindow?.__excaliflowLive || null;
  } catch {
    return null;
  }
}
var guide = createTourGuide({
  getBridge,
  send: (at) => state.link?.send({ type: "tour_ask", at }),
  say: showAction,
  film: createTourRecorder({
    canvases: () => getBridge()?.getLayers?.() || { layers: [] },
    speaker: () => els.remoteAudio.srcObject,
    caption: () => {
      const line = guide.active ? captionLine.current() : null;
      return line?.source === "model" ? line.text : "";
    }
  })
});
var ops = createBoardOps({ getBridge, guide, say: showAction });
function showError(msg) {
  if (!msg) {
    els.errorBanner.classList.add("hidden");
    return;
  }
  els.errorBannerText.textContent = msg;
  els.errorBanner.classList.remove("hidden");
}
function formatActionSummary(raw) {
  const parts = String(raw || "").split(" \xB7 ").map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 2) return parts.join(" \xB7 ") || "Updated board";
  return `${parts.slice(0, 2).join(" \xB7 ")} (+${parts.length - 2} more)`;
}
var STATE_WORDS = {
  listening: "Listening",
  thinking: "Thinking",
  drawing: "Drawing",
  talking: "Gemini",
  muted: "Muted",
  reconnecting: "Reconnecting"
};
function tipFor(voiceState) {
  if (voiceState === "muted") return "Gemini can\u2019t hear you";
  if (voiceState === "reconnecting") return "One moment";
  const hint = guide.hint();
  if (hint) return hint;
  return state.elementCount > 0 ? "Say what to change" : "Say \u201CDraw a RAG pipeline\u201D";
}
function renderBar() {
  if (!state.sessionActive) return;
  const now = voice.state();
  if (els.voicePill.dataset.state !== now) els.voicePill.dataset.state = now;
  const word = guide.label && now !== "reconnecting" ? guide.label : STATE_WORDS[now];
  if (els.voiceState.textContent !== word) els.voiceState.textContent = word;
  const line = now === "reconnecting" || now === "muted" ? null : captionLine.current();
  const text = line?.text || tipFor(now);
  if (els.captionText.textContent === text) return;
  els.captionText.textContent = text;
  els.captionLine.classList.toggle("tip", !line);
  els.captionLine.classList.toggle("done", line?.source === "action");
  els.captionLine.classList.toggle("long", els.captionText.offsetWidth > els.captionLine.clientWidth);
}
function showAction(text) {
  captionLine.set({ id: `action-${++state.actionCount}`, source: "action", text: formatActionSummary(text) });
  renderBar();
}
function showDrawing() {
  voice.drawing(true);
  clearTimeout(state.drawingTimer);
  state.drawingTimer = setTimeout(() => {
    if (!state.penBusy) voice.drawing(false);
    renderBar();
  }, DRAWING_FLASH_MS);
}
function glowNamed(event) {
  if (event.event_type === "output.transcript.start") {
    if (event.source === "user") state.heard = { id: event.transcript_id, text: "", glowed: /* @__PURE__ */ new Set() };
    return;
  }
  const heard = state.heard;
  if (event.event_type !== "output.transcript.delta" || !heard || heard.id !== event.transcript_id || !event.text) return;
  const sentence = heard.text + event.text;
  if (event.transcription_type !== "interim") heard.text = sentence;
  const bridge = getBridge();
  if (!bridge?.isReady()) return;
  const fresh = matchNames(sentence, bridge.getElements()).filter((id) => !heard.glowed.has(id));
  if (fresh.length === 0) return;
  for (const id of fresh) heard.glowed.add(id);
  bridge.glow?.(fresh);
}
function hearMic(rms) {
  voice.level(rms);
  guide.micLevel(rms);
}
function reportDock() {
  if (!state.voiceEnabled) return;
  const top = els.voicePill.getBoundingClientRect().top;
  if (top > 0) getBridge()?.setSafeBottom?.(window.innerHeight - top + DOCK_GAP_PX);
}
function setVoiceEnabled(enabled) {
  state.voiceEnabled = enabled;
  els.voiceDock.classList.toggle("hidden", !enabled);
  els.emptyHint.classList.toggle("hidden", !enabled);
  getBridge()?.setVoiceEnabled(enabled);
  if (!enabled) {
    setHelpOpen(false);
    els.apiKeyBanner.classList.add("hidden");
    showError("");
    if (state.sessionActive || state.sessionConnecting) stopSession();
  }
  reportDock();
}
function setHelpOpen(open) {
  els.helpPopover.classList.toggle("hidden", !open);
  els.helpBtn.setAttribute("aria-expanded", open ? "true" : "false");
  syncEmptyHint();
}
function applyTheme(isDark) {
  document.body.classList.toggle("theme-dark", Boolean(isDark));
  document.body.classList.toggle("theme-light", !isDark);
}
function syncEmptyHint() {
  const helpOpen = !els.helpPopover.classList.contains("hidden");
  const hide = state.sessionActive || state.sessionConnecting || state.elementCount > 0 || helpOpen;
  els.emptyHint.classList.toggle("fade", hide);
}
function syncMuteUi() {
  els.muteBtn.classList.toggle("muted", state.muted);
  els.muteOnIcon.classList.toggle("hidden", state.muted);
  els.muteOffIcon.classList.toggle("hidden", !state.muted);
  const label = state.muted ? "Unmute microphone" : "Mute microphone";
  els.muteBtn.title = label;
  els.muteBtn.setAttribute("aria-label", label);
  els.muteBtn.setAttribute("aria-pressed", state.muted ? "true" : "false");
}
function setSilent(silent) {
  els.remoteAudio.muted = silent;
  els.speakBtn.classList.toggle("muted", silent);
  els.speakBtn.title = silent ? "Turn on Gemini\u2019s voice" : "Turn off Gemini\u2019s voice";
  els.speakBtn.setAttribute("aria-pressed", String(!silent));
}
function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1e3));
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}
function humanizeStartError(err) {
  console.error("[excaliflow-live] start error:", err);
  const name = err?.name || "";
  const msg = String(err?.message || "");
  const port = window.location.port || "4188";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Microphone access was blocked. Allow microphone permission in your browser site settings and click Talk & Sketch again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your microphone is in use by another app. Close the other app and try again.";
  }
  if (/secure context|mediaDevices/i.test(msg)) {
    return `Microphone access requires http://127.0.0.1:${port} or http://localhost:${port} (not a plain LAN IP).`;
  }
  if (/GEMINI_API_KEY/i.test(msg)) {
    return "GEMINI_API_KEY is missing. Add it to .env and restart the server.";
  }
  if (/\b503\b|unavailable|overloaded/i.test(msg)) {
    return "Gemini Live is temporarily unavailable. Please try again in a moment.";
  }
  if (/quota|429|resource_exhausted/i.test(msg)) {
    return "Gemini API quota reached. Please wait a moment and try again.";
  }
  if (/api.?key|permission|unauthenticated|401|403/i.test(msg)) {
    return "Authentication failed. Check your GEMINI_API_KEY and access to gemini-live-1.";
  }
  if (/not.?found|404|unsupported.*model/i.test(msg)) {
    return "Configured Live model was not found. Ensure EXCALIFLOW_LIVE_MODEL=gemini-live-1 and your key has Live API access.";
  }
  if (/timeout|timed out/i.test(msg)) {
    return "Connection timed out while joining the voice session. Check your network and try again.";
  }
  return msg ? `Could not start voice session: ${msg.slice(0, 140)}` : "Could not start voice session.";
}
function humanizeLiveError(rawErr) {
  console.error("[excaliflow-live] live error:", rawErr);
  const msg = rawErr?.message || (typeof rawErr === "string" ? rawErr : "");
  if (/\b503\b|unavailable|overloaded/i.test(msg)) {
    return "Gemini Live is temporarily unavailable. Please try again in a moment.";
  }
  if (/quota|429|resource_exhausted/i.test(msg)) {
    return "Gemini API quota reached. Please wait a moment and try again.";
  }
  if (/auth.?token|unauthenticated|api.?key|permission|401|403/i.test(msg)) {
    return "Voice session authentication failed. Check GEMINI_API_KEY and model access.";
  }
  return msg ? `Voice session error: ${msg.slice(0, 140)}` : "Voice session encountered an error.";
}
function renderCaptions(rows) {
  const row = rows.at(-1);
  if (!row) return;
  const key = `${row.id}|${row.text}`;
  if (key !== state.lastCaption) {
    state.lastCaption = key;
    captionLine.set(row);
  }
}
function persistBoardNow() {
  clearTimeout(state.persistTimer);
  state.persistTimer = null;
  const bridge = getBridge();
  if (!bridge?.isReady() || !state.restoredFromStorage) return;
  try {
    const ws = bridge.getWorkspace?.();
    if (!ws) return;
    const board = JSON.stringify(ws);
    if (board === state.savedBoard) return;
    const hasAnyElements = Array.isArray(ws.tabs) ? ws.tabs.some((t) => Array.isArray(t?.elements) && t.elements.length > 0) : Array.isArray(ws.elements) && ws.elements.length > 0;
    if (!hasAnyElements) {
      localStorage.removeItem(WORKSPACE_STORAGE_KEY);
      localStorage.removeItem(LEGACY_BOARD_STORAGE_KEY);
    } else {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, board);
    }
    state.savedBoard = board;
    state.saveFailed = false;
  } catch (err) {
    console.error("[talkboard] could not save the board:", err);
    if (!state.saveFailed) showError("The board could not be saved in this browser, so it will be gone after a reload. Export it as JSON to keep it.");
    state.saveFailed = true;
  }
}
function adoptBoard(raw) {
  const bridge = getBridge();
  if (!raw || !state.restoredFromStorage || state.persistTimer || !bridge?.isReady()) return;
  try {
    const theirs = JSON.parse(raw);
    const mine = bridge.getWorkspace();
    const at = mine.tabs?.find((t) => t.id === theirs.activeTabId);
    const tab = theirs.tabs?.find((t) => t.id === theirs.activeTabId);
    if (at && tab) Object.assign(tab, { scrollX: at.scrollX, scrollY: at.scrollY, zoom: at.zoom });
    if (!bridge.restoreWorkspace(theirs)) return;
    state.savedBoard = JSON.stringify(bridge.getWorkspace());
    state.elementCount = bridge.getElementCount();
    guide.boardChanged();
    syncEmptyHint();
    scheduleBoardNotes();
    scheduleCanvasSnapshot({ allowEmpty: state.elementCount === 0 });
  } catch {
  }
}
function scheduleBoardPersist() {
  clearTimeout(state.persistTimer);
  state.persistTimer = setTimeout(persistBoardNow, 350);
}
function restorePersistedBoard(bridge) {
  if (state.restoredFromStorage || !bridge?.isReady()) return;
  state.restoredFromStorage = true;
  if ((bridge.getElementCount?.() || 0) > 0) return;
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY) || localStorage.getItem(LEGACY_BOARD_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (bridge.restoreWorkspace?.(saved)) {
      state.elementCount = bridge.getElementCount?.() || 0;
      applyTheme(Boolean(bridge.isDarkTheme?.()));
      state.savedBoard = JSON.stringify(bridge.getWorkspace());
      syncEmptyHint();
    }
  } catch {
  }
}
function sendCanvasSnapshot(animRetry = 0) {
  const bridge = getBridge();
  if (!state.sessionActive || !bridge?.isReady()) return;
  if (bridge.isAnimating?.() && animRetry < VISION_MAX_ANIM_RETRIES) {
    clearTimeout(state.visionTimer);
    state.visionTimer = setTimeout(() => {
      sendCanvasSnapshot(animRetry + 1);
    }, VISION_ANIM_RETRY_MS);
    return;
  }
  const now = Date.now();
  const elapsed = now - state.lastVisionSentAt;
  if (elapsed < VISION_MIN_INTERVAL_MS) {
    clearTimeout(state.visionTimer);
    state.visionTimer = setTimeout(() => {
      sendCanvasSnapshot();
    }, VISION_MIN_INTERVAL_MS - elapsed + 20);
    return;
  }
  const allowEmpty = state.pendingAllowEmptyVision;
  state.pendingAllowEmptyVision = false;
  const data = captureBoard({ allowEmpty });
  if (!data) return;
  state.lastVisionSentAt = Date.now();
  state.link?.send({ type: "frame", data });
}
var captureBoard = (options) => getBridge()?.captureJpegBase64?.(800, 450, 0.72, options) || null;
function scheduleCanvasSnapshot({ allowEmpty = false } = {}) {
  if (!state.sessionActive) return;
  if (allowEmpty) state.pendingAllowEmptyVision = true;
  clearTimeout(state.visionTimer);
  state.visionTimer = setTimeout(() => {
    sendCanvasSnapshot();
  }, VISION_DEBOUNCE_MS);
}
function scheduleBoardNotes() {
  if (!state.sessionActive) return;
  clearTimeout(state.noteTimer);
  state.noteTimer = setTimeout(() => state.link?.send({ type: "changed" }), NOTE_DEBOUNCE_MS);
}
function toolDone(drew) {
  if (drew) showDrawing();
  state.elementCount = getBridge()?.getElementCount?.() ?? state.elementCount;
  syncEmptyHint();
  scheduleBoardPersist();
}
function stopStreamTracks(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
    }
  }
}
function releaseLocalMediaAndAudio() {
  stopStreamTracks(state.micStream);
  state.micStream = null;
  state.audio?.close().catch(() => {
  });
  state.audio = null;
  try {
    els.remoteAudio.pause?.();
    els.remoteAudio.srcObject = null;
  } catch {
  }
}
function handleEvent(event) {
  const kind = event.event_type;
  voice.event(event);
  guide.event(event);
  if (kind.startsWith("output.transcript.")) {
    renderCaptions(captions.handleEvent(event));
    glowNamed(event);
  } else if (kind === "output.interrupted") {
    captions.markInterrupted();
  } else if (kind === "error") {
    showError(humanizeLiveError(event.error));
  }
  renderBar();
}
function setUiMode(mode) {
  if (mode === "idle") {
    els.voicePill.className = "voice-pill idle";
    els.talkBtn.classList.remove("hidden");
    els.talkBtn.disabled = !state.excaliflowFound;
    els.talkBtnText.textContent = state.hasApiKey ? "Talk & Sketch" : "Set up voice";
    els.talkDot.classList.add("hidden");
    els.micIcon.classList.remove("hidden");
    els.helpBtn.classList.remove("hidden");
    els.liveControls.classList.add("hidden");
  } else if (mode === "connecting") {
    els.voicePill.className = "voice-pill connecting";
    els.talkBtn.classList.remove("hidden");
    els.talkBtn.disabled = true;
    els.talkBtnText.textContent = "Connecting\u2026";
    els.talkDot.classList.remove("hidden");
    els.micIcon.classList.add("hidden");
    els.helpBtn.classList.remove("hidden");
    els.liveControls.classList.add("hidden");
  } else {
    els.voicePill.className = "voice-pill live";
    els.talkBtn.classList.add("hidden");
    els.helpBtn.classList.remove("hidden");
    els.liveControls.classList.remove("hidden");
    syncMuteUi();
  }
  syncEmptyHint();
  reportDock();
}
async function startSession() {
  if (!state.voiceEnabled || state.sessionActive || state.sessionConnecting) return;
  showError("");
  if (!state.hasApiKey) {
    els.apiKeyBanner.classList.remove("hidden");
    return;
  }
  if (!state.excaliflowFound) {
    showError("ExcaliFlow canvas file is missing (frontend/canvas/index.html). Restore it and restart.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showError(humanizeStartError(new Error("mediaDevices unavailable in non-secure context")));
    return;
  }
  try {
    els.remoteAudio.play?.().catch(() => {
    });
  } catch {
  }
  const bridge = getBridge();
  if (!bridge || !bridge.isReady()) {
    showError("Canvas is still loading. Try again in a second.");
    return;
  }
  const gen = ++state.sessionGen;
  state.sessionConnecting = true;
  state.audio = new AudioContext();
  setUiMode("connecting");
  try {
    const micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
    if (gen !== state.sessionGen) {
      stopStreamTracks(micStream);
      return;
    }
    state.micStream = micStream;
    state.link = openLink({
      audio: state.audio,
      mic: micStream,
      element: els.remoteAudio,
      hello: { state: ops.state(), frame: captureBoard() },
      ops,
      on: {
        event: handleEvent,
        toolDone,
        reconnecting(on) {
          voice.reconnecting(on);
          renderBar();
        },
        closed(problem) {
          if (problem) showError(humanizeLiveError(problem));
          stopSession();
        }
      }
    });
    await state.link.ready;
    if (gen !== state.sessionGen) return;
    state.sessionActive = true;
    state.sessionConnecting = false;
    state.muted = false;
    state.startedAt = Date.now();
    captions.reset();
    captionLine.clear();
    voice.reset();
    state.lastCaption = "";
    state.heard = null;
    els.sessionTimer.textContent = "00:00";
    setUiMode("live");
    renderBar();
    meter.start({ mic: micStream, speaker: () => els.remoteAudio.srcObject, state: voice.state, onLevel: hearMic, onSpeaker: guide.speakerLevel });
    state.barTimer = setInterval(() => {
      guide.tick();
      renderBar();
    }, 100);
    state.timerInterval = setInterval(() => {
      els.sessionTimer.textContent = formatDuration(Date.now() - state.startedAt);
    }, 500);
    if (state.elementCount > 0) {
      scheduleBoardNotes();
      scheduleCanvasSnapshot();
    }
  } catch (err) {
    if (gen !== state.sessionGen) return;
    showError(humanizeStartError(err));
    stopSession();
  }
}
function stopSession() {
  state.sessionGen++;
  state.link?.close();
  state.link = null;
  releaseLocalMediaAndAudio();
  clearInterval(state.timerInterval);
  clearInterval(state.barTimer);
  clearTimeout(state.drawingTimer);
  clearTimeout(state.visionTimer);
  clearTimeout(state.noteTimer);
  meter.stop();
  guide.stop();
  state.sessionActive = false;
  state.sessionConnecting = false;
  state.muted = false;
  setUiMode("idle");
}
function syncFromBridge() {
  const b = getBridge();
  if (!b || !b.isReady()) return;
  b.setVoiceEnabled(state.voiceEnabled);
  applyTheme(Boolean(b.isDarkTheme()));
  state.elementCount = typeof b.getElementCount === "function" ? b.getElementCount() : 0;
  reportDock();
  restorePersistedBoard(b);
  syncEmptyHint();
}
async function init() {
  els.talkBtn.disabled = true;
  window.addEventListener("message", (ev) => {
    if (ev.origin !== window.location.origin || ev.source !== els.canvasFrame.contentWindow) return;
    if (ev.data?.source !== "excaliflow-live-canvas") return;
    if (ev.data.type === "CANVAS_READY") {
      syncFromBridge();
    } else if (ev.data.type === "TOGGLE_VOICE") {
      setVoiceEnabled(!state.voiceEnabled);
      try {
        localStorage.setItem(VOICE_PREF, String(state.voiceEnabled));
      } catch {
      }
    } else if (ev.data.type === "CANVAS_CHANGED") {
      state.elementCount = Number(ev.data.elementCount) || 0;
      syncEmptyHint();
      guide.boardChanged();
      scheduleBoardPersist();
      scheduleCanvasSnapshot({ allowEmpty: state.elementCount === 0 });
      scheduleBoardNotes();
    } else if (ev.data.type === "PEN") {
      state.penBusy = Boolean(ev.data.busy);
      if (state.sessionActive) voice.drawing(state.penBusy);
      renderBar();
    } else if (ev.data.type === "TOUCHED") {
      guide.touched();
      renderBar();
    } else if (ev.data.type === "FOCUS_CHANGED") {
      scheduleBoardNotes();
    } else if (ev.data.type === "THEME_CHANGED") {
      applyTheme(Boolean(ev.data.isDark));
      scheduleBoardPersist();
      scheduleCanvasSnapshot();
    } else if (ev.data.type === "STUDIO_CHANGED") {
      scheduleBoardPersist();
      scheduleCanvasSnapshot();
    }
  });
  els.canvasFrame.addEventListener("load", () => {
    setTimeout(syncFromBridge, 120);
  });
  syncFromBridge();
  new ResizeObserver(reportDock).observe(els.voicePill);
  window.addEventListener("resize", reportDock);
  window.addEventListener("storage", (ev) => {
    if (ev.key === WORKSPACE_STORAGE_KEY) adoptBoard(ev.newValue);
  });
  els.talkBtn.addEventListener("click", () => void startSession());
  els.endBtn.addEventListener("click", stopSession);
  els.helpBtn.addEventListener("click", () => {
    setHelpOpen(els.helpPopover.classList.contains("hidden"));
  });
  els.closeHelpBtn.addEventListener("click", () => setHelpOpen(false));
  document.addEventListener("click", (ev) => {
    if (!els.helpPopover.classList.contains("hidden") && !els.helpPopover.contains(ev.target) && ev.target !== els.helpBtn) {
      setHelpOpen(false);
    }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !els.helpPopover.classList.contains("hidden")) {
      setHelpOpen(false);
    }
  });
  window.addEventListener("blur", () => {
    if (!els.helpPopover.classList.contains("hidden")) {
      setHelpOpen(false);
    }
  });
  els.muteBtn.addEventListener("click", () => {
    if (!state.micStream) return;
    state.muted = !state.muted;
    for (const track of state.micStream.getAudioTracks()) track.enabled = !state.muted;
    voice.muted(state.muted);
    syncMuteUi();
    renderBar();
  });
  try {
    setSilent(localStorage.getItem(SILENT_PREF) === "true");
  } catch {
  }
  els.speakBtn.addEventListener("click", () => {
    setSilent(!els.remoteAudio.muted);
    try {
      localStorage.setItem(SILENT_PREF, String(els.remoteAudio.muted));
    } catch {
    }
  });
  els.dismissSetupBtn.addEventListener("click", () => {
    els.apiKeyBanner.classList.add("hidden");
    els.talkBtn.focus();
  });
  els.dismissErrorBtn.addEventListener("click", () => showError(""));
  const cleanup = () => {
    persistBoardNow();
    if (state.sessionActive || state.sessionConnecting) stopSession();
  };
  window.addEventListener("beforeunload", cleanup);
  window.addEventListener("pagehide", cleanup);
  try {
    const resp = await fetch("/api/config");
    if (!resp.ok) throw new Error("Voice configuration unavailable");
    const cfg = await resp.json();
    state.hasApiKey = Boolean(cfg.hasApiKey);
    state.excaliflowFound = cfg.excaliflowFound !== false;
    let enabled = state.hasApiKey;
    try {
      const saved = localStorage.getItem(VOICE_PREF);
      if (saved !== null) enabled = saved === "true";
    } catch {
    }
    setVoiceEnabled(enabled);
    if (!state.hasApiKey) {
      els.emptyHint.textContent = "Draw by hand or add voice control";
    }
    if (!state.excaliflowFound) {
      showError("ExcaliFlow canvas file not found (frontend/canvas/index.html). Restore it and restart.");
    } else if (cfg.restartNeeded !== false) {
      showError('The server is still running an older version, so diagrams may look wrong. Stop it, run "uv run backend/server.py" again and reload this page.');
    }
  } catch {
    showError("Could not load voice settings. Refresh the page to try again.");
    return;
  }
  setUiMode("idle");
}
void init();
//# sourceMappingURL=live-client.bundle.js.map
