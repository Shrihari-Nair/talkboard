(() => {
  // src/arrow-router.mjs
  var BOX_TYPES = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
  var SIDES = ["top", "right", "bottom", "left"];
  var NORMAL = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
  var OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };
  var DX = [0, 1, 0, -1];
  var DY = [-1, 0, 1, 0];
  var PORT_GAP = 5;
  var CLEARANCE = 22;
  var TIGHT_CLEARANCES = [14, 8, 6];
  var MIN_DIRECT_GAP = 22;
  var PORT_SPACING = 20;
  var MIN_PORT_SPACING = 11;
  var CORNER = 12;
  var MANUAL_BEND = 12;
  var BEND_COST = 32;
  var OFF_FLOW_COST = 120;
  var CROSS_COST = 45;
  var SHARE_COST = 30;
  var MIXED_SIDE_COST = 60;
  var BUSY_SIDE_COST = 14;
  var PINNED_SIDE_COST = 300;
  var BLOCKED_COST = 5e3;
  var ZONE_LANE = 16;
  var AVOID_MARGIN = 28;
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
  function segmentHits(ax, ay, bx, by, r, pad) {
    const e = 0.01;
    return Math.max(ax, bx) > r.x - pad + e && Math.min(ax, bx) < r.r + pad - e && Math.max(ay, by) > r.y - pad + e && Math.min(ay, by) < r.b + pad - e;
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
  function isVerticalSide(side) {
    return side === "top" || side === "bottom";
  }
  function sideReach(r, side) {
    const half = (isVerticalSide(side) ? r.w : r.h) / 2;
    if (r.type === "ellipse" || r.type === "diamond") return half * 0.5;
    return Math.max(4, half - CORNER);
  }
  function sideCenter(r, side) {
    return isVerticalSide(side) ? r.cx : r.cy;
  }
  function portPoint(r, side, at) {
    const vertical = isVerticalSide(side);
    const halfAlong = (vertical ? r.w : r.h) / 2;
    const halfOut = (vertical ? r.h : r.w) / 2;
    const u = Math.max(-1, Math.min(1, (at - sideCenter(r, side)) / halfAlong));
    let out = halfOut;
    if (r.type === "ellipse") out = halfOut * Math.sqrt(1 - u * u);
    else if (r.type === "diamond") out = halfOut * (1 - Math.abs(u));
    out += PORT_GAP;
    const [nx, ny] = NORMAL[side];
    return vertical ? { x: at, y: r.cy + ny * out } : { x: r.cx + nx * out, y: at };
  }
  function stubEnd(r, side, at, clearance) {
    if (side === "top") return { x: at, y: r.y - clearance };
    if (side === "bottom") return { x: at, y: r.b + clearance };
    if (side === "left") return { x: r.x - clearance, y: at };
    return { x: r.r + clearance, y: at };
  }
  function flowSides(from, to, vertical) {
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    const gapX = Math.max(to.x - from.r, from.x - to.r);
    const gapY = Math.max(to.y - from.b, from.y - to.b);
    const forward = (vertical ? dy : dx) >= 0;
    const useVertical = gapY > 0 && gapX > 0 ? vertical === forward : gapY >= gapX;
    const out = useVertical ? dy >= 0 ? "bottom" : "top" : dx >= 0 ? "right" : "left";
    return { out, in: OPPOSITE[out], gap: Math.max(gapX, gapY) };
  }
  var Heap = class {
    constructor() {
      this.k = [];
      this.v = [];
    }
    get size() {
      return this.k.length;
    }
    push(key, val) {
      const { k, v } = this;
      let i = k.length;
      k.push(key);
      v.push(val);
      while (i > 0) {
        const p = i - 1 >> 1;
        if (k[p] <= key) break;
        k[i] = k[p];
        v[i] = v[p];
        i = p;
      }
      k[i] = key;
      v[i] = val;
    }
    pop() {
      const { k, v } = this;
      const top = v[0];
      const key = k.pop();
      const val = v.pop();
      const n = k.length;
      if (n > 0) {
        let i = 0;
        for (; ; ) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= key) break;
          k[i] = k[c];
          v[i] = v[c];
          i = c;
        }
        k[i] = key;
        v[i] = val;
      }
      return top;
    }
  };
  function buildLines(values) {
    const sorted = [...new Set(values)].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < sorted.length; i++) {
      out.push(sorted[i]);
      if (i + 1 < sorted.length && sorted[i + 1] - sorted[i] > 14) out.push((sorted[i] + sorted[i + 1]) / 2);
    }
    return out;
  }
  function zoneBorders(elements) {
    return elements.filter((e) => e?.type === "zone" && e.width > 0 && e.height > 0).flatMap((z) => {
      const [r, b] = [z.x + z.width, z.y + z.height];
      return [
        { h: true, at: z.y, lo: z.x, hi: r, beside: z.y - ZONE_LANE, border: true },
        { h: true, at: b, lo: z.x, hi: r, beside: b + ZONE_LANE, border: true },
        { h: false, at: z.x, lo: z.y, hi: b, beside: z.x - ZONE_LANE, border: true },
        { h: false, at: r, lo: z.y, hi: b, beside: r + ZONE_LANE, border: true }
      ];
    });
  }
  function trafficCost(ax, ay, bx, by, used) {
    let cost = 0;
    const horizontal = ay === by;
    for (const s of used) {
      if (horizontal === s.h) {
        if (Math.abs((horizontal ? ay : ax) - s.at) >= 7) continue;
        const lo = Math.max(horizontal ? Math.min(ax, bx) : Math.min(ay, by), s.lo);
        const hi = Math.min(horizontal ? Math.max(ax, bx) : Math.max(ay, by), s.hi);
        if (hi - lo > 0.5) cost += SHARE_COST + (hi - lo);
      } else if (!s.border) {
        const mine = horizontal ? ay : ax;
        const lo = horizontal ? Math.min(ax, bx) : Math.min(ay, by);
        const hi = horizontal ? Math.max(ax, bx) : Math.max(ay, by);
        if (s.at >= lo && s.at < hi && mine > s.lo && mine < s.hi) cost += CROSS_COST;
      }
    }
    return cost;
  }
  function search(starts, goals, rects, clearance, used, allowBlocked, crossCost = CROSS_COST) {
    const xv = [];
    const yv = [];
    for (const r of rects) {
      xv.push(r.x - clearance, r.r + clearance);
      yv.push(r.y - clearance, r.b + clearance);
    }
    for (const p of [...starts, ...goals]) {
      xv.push(p.stub.x);
      yv.push(p.stub.y);
    }
    for (const s2 of used) if (s2.border && s2.beside !== void 0) (s2.h ? yv : xv).push(s2.beside);
    const xs = buildLines(xv);
    const ys = buildLines(yv);
    const nx = xs.length;
    const ny = ys.length;
    const xi = new Map(xs.map((x, i) => [x, i]));
    const yi = new Map(ys.map((y, i) => [y, i]));
    const blockedH = new Uint8Array(nx * ny);
    const blockedV = new Uint8Array(nx * ny);
    const e = 0.01;
    for (const r of rects) {
      const x0 = r.x - clearance + e;
      const x1 = r.r + clearance - e;
      const y0 = r.y - clearance + e;
      const y1 = r.b + clearance - e;
      for (let iy = 0; iy < ny && ys[iy] < y1; iy++) {
        const inY = ys[iy] > y0;
        const spansY = iy + 1 < ny && ys[iy + 1] > y0;
        if (!inY && !spansY) continue;
        for (let ix = 0; ix < nx && xs[ix] < x1; ix++) {
          if (inY && ix + 1 < nx && xs[ix + 1] > x0) blockedH[iy * nx + ix] = 1;
          if (spansY && xs[ix] > x0) blockedV[iy * nx + ix] = 1;
        }
      }
    }
    const trafficH = new Float64Array(nx * ny);
    const trafficV = new Float64Array(nx * ny);
    for (const s2 of used) {
      const [along, across, na, nc] = s2.h ? [xs, ys, nx, ny] : [ys, xs, ny, nx];
      const [same, other] = s2.h ? [trafficH, trafficV] : [trafficV, trafficH];
      const index = s2.h ? (a, c) => c * nx + a : (a, c) => a * nx + c;
      let a0 = 0;
      while (a0 + 1 < na && along[a0 + 1] <= s2.lo) a0++;
      for (let c = 0; c < nc && across[c] < s2.at + 7; c++) {
        if (across[c] > s2.at - 7) {
          for (let a = a0; a + 1 < na && along[a] < s2.hi; a++) {
            const shared = Math.min(along[a + 1], s2.hi) - Math.max(along[a], s2.lo);
            if (shared > 0.5) same[index(a, c)] += SHARE_COST + shared;
          }
        }
        if (!s2.border && c + 1 < nc && s2.at >= across[c] && s2.at < across[c + 1]) {
          for (let a = a0; a < na && along[a] < s2.hi; a++) if (along[a] > s2.lo) other[index(a, c)] += crossCost;
        }
      }
    }
    const best = new Float64Array(nx * ny * 4).fill(Infinity);
    const prev = new Int32Array(nx * ny * 4).fill(-1);
    const startOf = /* @__PURE__ */ new Map();
    const goalAt = /* @__PURE__ */ new Map();
    for (const g of goals) {
      const v = yi.get(g.stub.y) * nx + xi.get(g.stub.x);
      if (!goalAt.has(v)) goalAt.set(v, []);
      goalAt.get(v).push(g);
    }
    const goalInfo = goals.map((g) => ({ x: g.stub.x, y: g.stub.y, cost: g.cost, dir: SIDES.indexOf(OPPOSITE[g.side]) }));
    const estimate = (x, y, d) => {
      let m = Infinity;
      for (const g of goalInfo) {
        const dx = g.x - x;
        const dy = g.y - y;
        const straight = d === g.dir && (DX[d] ? dy === 0 && dx * DX[d] >= 0 : dx === 0 && dy * DY[d] >= 0);
        const bends = straight ? 0 : (d & 1) === (g.dir & 1) ? 2 : 1;
        m = Math.min(m, Math.abs(dx) + Math.abs(dy) + g.cost + bends * BEND_COST);
      }
      return m;
    };
    const heap = new Heap();
    for (const s2 of starts) {
      const state = (yi.get(s2.stub.y) * nx + xi.get(s2.stub.x)) * 4 + SIDES.indexOf(s2.side);
      if (s2.cost < best[state]) {
        best[state] = s2.cost;
        startOf.set(state, s2);
        heap.push(s2.cost + estimate(s2.stub.x, s2.stub.y, state & 3), state);
      }
    }
    let endCost = Infinity;
    let endState = -1;
    let endGoal = null;
    const closed = new Uint8Array(nx * ny * 4);
    while (heap.size > 0) {
      if (heap.k[0] >= endCost) break;
      const state = heap.pop();
      if (closed[state]) continue;
      closed[state] = 1;
      const dir = state & 3;
      const v = state >> 2;
      const ix = v % nx;
      const iy = (v - ix) / nx;
      const g = best[state];
      for (const goal of goalAt.get(v) || []) {
        const inDir = SIDES.indexOf(OPPOSITE[goal.side]);
        if (inDir === (dir + 2 & 3)) continue;
        const total = g + goal.cost + (inDir === dir ? 0 : BEND_COST);
        if (total < endCost) {
          endCost = total;
          endState = state;
          endGoal = goal;
        }
      }
      for (let d = 0; d < 4; d++) {
        if (d === (dir + 2 & 3)) continue;
        const jx = ix + DX[d];
        const jy = iy + DY[d];
        if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
        const nextState = (jy * nx + jx) * 4 + d;
        if (closed[nextState]) continue;
        const ax = xs[ix];
        const ay = ys[iy];
        const bx = xs[jx];
        const by = ys[jy];
        let cost = Math.abs(bx - ax) + Math.abs(by - ay) + (d === dir ? 0 : BEND_COST);
        if (g + cost >= best[nextState]) continue;
        const edge = d === 1 || d === 2 ? v : jy * nx + jx;
        const horizontal = (d & 1) === 1;
        if ((horizontal ? blockedH : blockedV)[edge]) {
          if (!allowBlocked) continue;
          cost += BLOCKED_COST;
        }
        cost += (horizontal ? trafficH : trafficV)[edge];
        if (g + cost >= best[nextState]) continue;
        best[nextState] = g + cost;
        prev[nextState] = state;
        heap.push(g + cost + estimate(bx, by, d), nextState);
      }
    }
    if (!endGoal) return null;
    const pts = [endGoal.point];
    let s = endState;
    let first = s;
    while (s >= 0) {
      const v = s >> 2;
      pts.push({ x: xs[v % nx], y: ys[(v - v % nx) / nx] });
      first = s;
      s = prev[s];
    }
    const start = startOf.get(first);
    pts.push(start.point);
    return { start, goal: endGoal, points: simplify(pts.reverse()), blocked: endCost >= BLOCKED_COST };
  }
  function simplify(pts) {
    const out = [];
    for (const p of pts) {
      const a = out[out.length - 1];
      if (a && Math.abs(a.x - p.x) < 0.01 && Math.abs(a.y - p.y) < 0.01) continue;
      const z = out[out.length - 2];
      if (a && z && (Math.abs(z.x - a.x) < 0.01 && Math.abs(a.x - p.x) < 0.01 || Math.abs(z.y - a.y) < 0.01 && Math.abs(a.y - p.y) < 0.01)) {
        out[out.length - 1] = p;
      } else {
        out.push(p);
      }
    }
    return out;
  }
  function toSegments(points) {
    const segs = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const h = Math.abs(a.y - b.y) < 0.01;
      segs.push(
        h ? { h, at: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) } : { h, at: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) }
      );
    }
    return segs;
  }
  var NEARBY = 160;
  function findPath(job, portsFor, used) {
    const { from, to } = job;
    const area = {
      x: Math.min(from.x, to.x) - NEARBY,
      y: Math.min(from.y, to.y) - NEARBY,
      r: Math.max(from.r, to.r) + NEARBY,
      b: Math.max(from.b, to.b) + NEARBY
    };
    const near = job.rects.filter((r) => overlaps(r, area));
    if (near.length < job.rects.length) {
      const inArea = used.filter((s) => s.h ? s.at > area.y && s.at < area.b && s.hi > area.x && s.lo < area.r : s.at > area.x && s.at < area.r && s.hi > area.y && s.lo < area.b);
      const res = findPathAmong({ ...job, rects: near }, portsFor, inArea);
      const far = job.rects.filter((r) => !near.includes(r));
      const hits = toSegments(res.points).some((s) => far.some((r) => s.h ? segmentHits(s.lo, s.at, s.hi, s.at, r, 5) : segmentHits(s.at, s.lo, s.at, s.hi, r, 5)));
      if (!res.blocked && !hits) return res;
    }
    return findPathAmong(job, portsFor, used);
  }
  function findPathAmong(job, portsFor, used) {
    const preferred = job.flow.gap >= MIN_DIRECT_GAP ? Math.min(CLEARANCE, Math.floor(job.flow.gap / 2) - 1) : CLEARANCE;
    const clearances = [preferred, ...TIGHT_CLEARANCES.filter((c) => c < preferred)];
    for (const c of clearances) {
      const { starts: starts2, goals: goals2 } = portsFor(c);
      const open = (p, own) => !job.rects.some((r) => r.id !== own.id && segmentHits(p.point.x, p.point.y, p.stub.x, p.stub.y, r, Math.min(c, 3)));
      const s = starts2.filter((p) => open(p, job.from));
      const g = goals2.filter((p) => open(p, job.to));
      if (s.length === 0 || g.length === 0) continue;
      const res = search(s, g, job.rects, c, used, false, job.crossCost);
      if (res) return res;
    }
    const last = TIGHT_CLEARANCES[TIGHT_CLEARANCES.length - 1];
    const { starts, goals } = portsFor(last);
    return search(starts, goals, job.rects, last, used, true, job.crossCost);
  }
  function straightCoordinate(job) {
    const { from, to } = job;
    if (OPPOSITE[job.outSide] !== job.inSide) return null;
    const vertical = isVerticalSide(job.outSide);
    const [nx, ny] = NORMAL[job.outSide];
    const ahead = vertical ? (to.cy - from.cy) * ny : (to.cx - from.cx) * nx;
    if (ahead <= 0) return null;
    const a = sideCenter(from, job.outSide);
    const b = sideCenter(to, job.inSide);
    const sizeA = vertical ? from.w : from.h;
    const sizeB = vertical ? to.w : to.h;
    const at = sizeA <= sizeB ? a : b;
    const offA = Math.abs(at - a);
    const offB = Math.abs(at - b);
    if (offA > sideReach(from, job.outSide) || offB > sideReach(to, job.inSide)) return null;
    if (Math.abs(a - b) > Math.max(12, 0.3 * Math.min(sizeA, sizeB))) return null;
    const lineStart = portPoint(from, job.outSide, at);
    const lineEnd = portPoint(to, job.inSide, at);
    const others = job.rects.filter((r) => r.id !== from.id && r.id !== to.id);
    return others.some((r) => segmentHits(lineStart.x, lineStart.y, lineEnd.x, lineEnd.y, r, 6)) ? null : at;
  }
  function headingOf(job, end, side, other) {
    const axis = isVerticalSide(side) ? "x" : "y";
    const turnAt = job.points?.[end === "out" ? 2 : job.points.length - 3];
    const center = axis === "x" ? other.cx : other.cy;
    return job.points?.length > 3 && turnAt ? turnAt[axis] + center / 1e4 : center;
  }
  function assignSlots(jobs) {
    const groups = /* @__PURE__ */ new Map();
    const add = (job, end) => {
      const rect = end === "out" ? job.from : job.to;
      const other = end === "out" ? job.to : job.from;
      const side = end === "out" ? job.outSide : job.inSide;
      const key = `${rect.id}|${side}`;
      if (!groups.has(key)) groups.set(key, { rect, side, ends: [] });
      groups.get(key).ends.push({ job, end, toward: headingOf(job, end, side, other) });
    };
    const straightPairs = /* @__PURE__ */ new Map();
    for (const job of jobs) {
      job.straightAt = straightCoordinate(job);
      if (job.straightAt !== null) {
        const key = [job.from.id, job.to.id].sort().join("|");
        if (!straightPairs.has(key)) straightPairs.set(key, []);
        straightPairs.get(key).push(job);
      }
      add(job, "out");
      add(job, "in");
    }
    for (const pair of straightPairs.values()) {
      if (pair.length < 2) continue;
      const reach = Math.min(...pair.flatMap((j) => [
        sideReach(j.from, j.outSide) - Math.abs(j.straightAt - sideCenter(j.from, j.outSide)),
        sideReach(j.to, j.inSide) - Math.abs(j.straightAt - sideCenter(j.to, j.inSide))
      ]));
      const step = Math.min(PORT_SPACING, 2 * Math.max(0, reach) / (pair.length - 1));
      pair.forEach((j, i) => {
        j.straightAt += (i - (pair.length - 1) / 2) * step;
      });
    }
    for (const { rect, side, ends } of groups.values()) {
      const center = sideCenter(rect, side);
      const reach = sideReach(rect, side);
      const step = ends.length > 1 ? Math.min(PORT_SPACING, 2 * reach / (ends.length - 1)) : 0;
      const fixed = ends.filter((e) => e.job.straightAt !== null);
      const free = ends.filter((e) => e.job.straightAt === null).sort((a, b) => a.toward - b.toward);
      const set = (e, at) => {
        e.job[e.end === "out" ? "outAt" : "inAt"] = Math.max(center - reach, Math.min(center + reach, at));
      };
      const taken = [];
      for (const e of fixed) {
        set(e, e.job.straightAt);
        taken.push(e.job.straightAt);
      }
      if (fixed.length === 0) {
        free.forEach((e, i) => set(e, center + (i - (free.length - 1) / 2) * step));
        continue;
      }
      const mid = taken.reduce((s, t) => s + t, 0) / taken.length;
      const place = (list, sign) => {
        const edge = sign > 0 ? Math.max(...taken) : Math.min(...taken);
        const own = Math.min(PORT_SPACING, sign * (center + sign * reach - edge) / (list.length || 1));
        if (own >= MIN_PORT_SPACING) {
          list.forEach((e, i) => {
            const at = edge + sign * own * (i + 1);
            set(e, at);
            taken.push(at);
          });
          return;
        }
        for (const e of list) {
          let at = null;
          for (const dir of [sign, -sign]) {
            for (let k = 1; k <= ends.length && at === null; k++) {
              const c = mid + dir * k * step;
              if (Math.abs(c - center) <= reach + 0.01 && taken.every((t) => Math.abs(t - c) >= step * 0.9)) at = c;
            }
          }
          if (at === null) {
            const marks = [center - reach, ...taken, center + reach].sort((a, b) => a - b);
            let widest = -1;
            for (let i = 0; i + 1 < marks.length; i++) {
              if (marks[i + 1] - marks[i] > widest) {
                widest = marks[i + 1] - marks[i];
                at = i === 0 ? marks[0] : i + 2 === marks.length ? marks[i + 1] : (marks[i] + marks[i + 1]) / 2;
              }
            }
          }
          set(e, at);
          taken.push(at);
        }
      };
      place(free.filter((e) => e.toward < mid).reverse(), -1);
      place(free.filter((e) => e.toward >= mid), 1);
    }
  }
  function straightenJogs(jobs) {
    const ports = /* @__PURE__ */ new Map();
    const portsOn = (rect, side) => {
      const key = `${rect.id}|${side}`;
      if (!ports.has(key)) ports.set(key, /* @__PURE__ */ new Map());
      return ports.get(key);
    };
    for (const job of jobs) {
      portsOn(job.from, job.outSide).set(`${job.id}|out`, job.outAt);
      portsOn(job.to, job.inSide).set(`${job.id}|in`, job.inAt);
    }
    for (const job of jobs) {
      for (const end of ["out", "in"]) {
        const pts = end === "out" ? job.points : [...job.points].reverse();
        if (pts.length < 4) continue;
        const [p0, p1, p2, p3] = pts;
        const rect = end === "out" ? job.from : job.to;
        const side = end === "out" ? job.outSide : job.inSide;
        const axis = isVerticalSide(side) ? "x" : "y";
        const step = Math.abs(p2[axis] - p1[axis]);
        if (step >= 24 || Math.abs(p3[axis] - p2[axis]) > 0.01) continue;
        const at = p2[axis];
        if (Math.abs(at - sideCenter(rect, side)) > sideReach(rect, side)) continue;
        const mine = portsOn(rect, side);
        const key = `${job.id}|${end}`;
        if ([...mine].some(([k, v]) => k !== key && (Math.abs(v - at) < MIN_PORT_SPACING - 1 || (v - at) * (v - p0[axis]) < 0))) continue;
        const start = portPoint(rect, side, at);
        if (job.rects.some((r) => segmentHits(start.x, start.y, p2.x, p2.y, r, r === rect ? 0 : 5))) continue;
        const next = simplify([start, ...pts.slice(2)]);
        job.points = end === "out" ? next : next.reverse();
        job[end === "out" ? "outAt" : "inAt"] = at;
        mine.set(key, at);
      }
    }
  }
  function spreadLanes(jobs, kept) {
    const placed = [...kept];
    for (const job of jobs) {
      const pts = job.points;
      for (let i = 1; i + 2 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const horizontal = Math.abs(a.y - b.y) < 0.01;
        const axis = horizontal ? "y" : "x";
        const at = a[axis];
        const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
        const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
        const before = pts[i - 1];
        const after = pts[i + 2];
        const clash = (v) => placed.some((s) => s.h === horizontal && Math.abs(s.at - v) < 7 && Math.min(hi, s.hi) - Math.max(lo, s.lo) > 2);
        const crossings = (v) => trafficCost(...horizontal ? [lo, v, hi, v] : [v, lo, v, hi], placed) + trafficCost(before.x, before.y, horizontal ? before.x : v, horizontal ? v : before.y, placed) + trafficCost(horizontal ? after.x : v, horizontal ? v : after.y, after.x, after.y, placed);
        const between = pts.length === 4 && (before[axis] - at) * (after[axis] - at) < 0;
        const shifts = [9, -9, 18, -18, 27, -27, 36, -36].map((off) => at + off);
        const candidates = between ? [(before[axis] + after[axis]) / 2, ...clash(at) ? shifts : []] : clash(at) ? shifts : [];
        const now = clash(at) ? Infinity : crossings(at);
        for (const v of candidates) {
          if (Math.abs(v - at) < 0.5) break;
          if (clash(v) || crossings(v) > now) continue;
          const keeps = [before, after].every((n) => Math.sign(n[axis] - at) === Math.sign(n[axis] - v) && Math.abs(n[axis] - v) >= 10);
          if (!keeps) continue;
          const na = { ...a, [axis]: v };
          const nb = { ...b, [axis]: v };
          const ok = !job.rects.some((r) => {
            const own = r.id === job.from.id || r.id === job.to.id;
            return segmentHits(na.x, na.y, nb.x, nb.y, r, 5) || segmentHits(before.x, before.y, na.x, na.y, r, own ? 0 : 3) || segmentHits(nb.x, nb.y, after.x, after.y, r, own ? 0 : 3);
          });
          if (!ok) continue;
          pts[i] = na;
          pts[i + 1] = nb;
          break;
        }
      }
      placed.push(...toSegments(pts));
    }
  }
  var UNTANGLE_CROSS_COST = 260;
  var UNTANGLE_TRIES = 90;
  var UNTANGLE_WORK = 45e3;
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
  function freeSpots(rect, side, taken) {
    const center = sideCenter(rect, side);
    const reach = sideReach(rect, side);
    const marks = [...taken].sort((a, b) => a - b);
    const spots = marks.length === 0 ? [center] : [marks[0] - PORT_SPACING, marks[0] - MIN_PORT_SPACING, marks.at(-1) + MIN_PORT_SPACING, marks.at(-1) + PORT_SPACING];
    for (let i = 1; i < marks.length; i++) spots.push((marks[i - 1] + marks[i]) / 2);
    return spots.filter((at) => Math.abs(at - center) <= reach + 0.01 && marks.every((m) => Math.abs(m - at) >= MIN_PORT_SPACING - 1.5));
  }
  function untangle(jobs, kept) {
    const lines = new Map(jobs.map((j) => [j, toLine(drawRoute(j))]));
    const crossingsOf = (job, line = lines.get(job), skip = null) => jobs.reduce((n, o) => n + (o !== job && o !== skip && linesCross(line, lines.get(o)) ? 1 : 0), 0);
    const save = (job) => ({ points: job.points, outSide: job.outSide, inSide: job.inSide, outAt: job.outAt, inAt: job.inAt });
    const others = (skip) => [...kept, ...jobs.filter((j) => !skip.includes(j)).flatMap((j) => toSegments(j.points))];
    const endsOf = (job) => [["out", job.from, job.outSide, job.outAt], ["in", job.to, job.inSide, job.inAt]];
    const port = (rect, side, at, c, cost = 0) => ({ side, at, cost, point: portPoint(rect, side, at), stub: stubEnd(rect, side, at, c) });
    let tries = Math.min(UNTANGLE_TRIES, Math.floor(UNTANGLE_WORK / jobs.length ** 2));
    const reroute = (job, used) => {
      const res = findPath({ ...job, crossCost: UNTANGLE_CROSS_COST }, (c) => ({ starts: [port(job.from, job.outSide, job.outAt, c)], goals: [port(job.to, job.inSide, job.inAt, c)] }), used);
      job.points = res.points;
      return !res.blocked;
    };
    const swapEnds = (a, b) => {
      for (const [endA, rectA, sideA, atA] of endsOf(a)) {
        for (const [endB, rectB, sideB, atB] of endsOf(b)) {
          if (rectA !== rectB || sideA !== sideB || tries-- <= 0) continue;
          const old = [save(a), save(b)];
          const before = crossingsOf(a) + crossingsOf(b, lines.get(b), a);
          a[`${endA}At`] = atB;
          b[`${endB}At`] = atA;
          const used = others([a, b]);
          const fine = reroute(a, used) && reroute(b, [...used, ...toSegments(a.points)]);
          const [lineA, lineB] = [toLine(drawRoute(a)), toLine(drawRoute(b))];
          const after = crossingsOf(a, lineA, b) + crossingsOf(b, lineB, a) + (linesCross(lineA, lineB) ? 1 : 0);
          if (fine && after < before) {
            lines.set(a, lineA);
            lines.set(b, lineB);
            return true;
          }
          Object.assign(a, old[0]);
          Object.assign(b, old[1]);
        }
      }
      return false;
    };
    const anotherWay = (job) => {
      if (tries-- <= 0) return false;
      const taken = /* @__PURE__ */ new Map();
      for (const o of jobs) {
        if (o === job) continue;
        for (const [, rect, side, at] of endsOf(o)) {
          const key = `${rect.id}|${side}`;
          taken.set(key, [...taken.get(key) || [], at]);
        }
      }
      const ports = (rect, end, now, flowSide, must, pin, c) => SIDES.filter((side) => !must || side === must).flatMap((side) => {
        const cost = (side === (pin || flowSide) ? 0 : OFF_FLOW_COST / 2) + (pin && pin !== side ? PINNED_SIDE_COST : 0);
        const spots = freeSpots(rect, side, taken.get(`${rect.id}|${side}`) || []);
        return (side === now[0] ? [...spots, now[1]] : spots).map((at) => port(rect, side, at, c, cost));
      });
      const old = save(job);
      const before = crossingsOf(job);
      const res = findPath({ ...job, crossCost: UNTANGLE_CROSS_COST }, (c) => ({
        starts: ports(job.from, "out", [old.outSide, old.outAt], job.flow.out, job.mustOut, job.pinOut, c),
        goals: ports(job.to, "in", [old.inSide, old.inAt], job.flow.in, job.mustIn, job.pinIn, c)
      }), others([job]));
      Object.assign(job, { points: res.points, outSide: res.start.side, outAt: res.start.at, inSide: res.goal.side, inAt: res.goal.at });
      const line = toLine(drawRoute(job));
      if (!res.blocked && crossingsOf(job, line) < before) {
        lines.set(job, line);
        return true;
      }
      Object.assign(job, old);
      return false;
    };
    for (let round = 0, better = true; better && round < 4 && tries > 0; round++) {
      better = false;
      for (let i = 0; i < jobs.length; i++) {
        for (let j = i + 1; j < jobs.length && tries > 0; j++) {
          if (linesCross(lines.get(jobs[i]), lines.get(jobs[j]))) better = swapEnds(jobs[i], jobs[j]) || better;
        }
      }
      const tangled = jobs.map((j) => [j, crossingsOf(j)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      for (const [job] of tangled) if (crossingsOf(job) > 0) better = anotherWay(job) || better;
    }
  }
  function lineSamples(out, a, b) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) return;
    const n = Math.max(1, Math.round(len / 8));
    const tx = (b.x - a.x) / len;
    const ty = (b.y - a.y) / len;
    for (let i = out.length ? 1 : 0; i <= n; i++) out.push({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n, tx, ty });
  }
  function roundedSamples(points, radius) {
    const out = [];
    let from = points[0];
    for (let i = 1; i + 1 < points.length; i++) {
      const p = points[i];
      const a = points[i - 1];
      const b = points[i + 1];
      const la = Math.hypot(p.x - a.x, p.y - a.y);
      const lb = Math.hypot(b.x - p.x, b.y - p.y);
      const r = Math.min(radius, i === 1 ? la * 0.7 : la / 2, i + 2 === points.length ? lb * 0.6 : lb / 2);
      const s = { x: p.x + (a.x - p.x) / la * r, y: p.y + (a.y - p.y) / la * r };
      const e = { x: p.x + (b.x - p.x) / lb * r, y: p.y + (b.y - p.y) / lb * r };
      lineSamples(out, from, s);
      const n = Math.max(4, Math.round(r / 3));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const m = 1 - t;
        const dx = m * (p.x - s.x) + t * (e.x - p.x);
        const dy = m * (p.y - s.y) + t * (e.y - p.y);
        const d = Math.hypot(dx, dy) || 1;
        out.push({ x: m * m * s.x + 2 * m * t * p.x + t * t * e.x, y: m * m * s.y + 2 * m * t * p.y + t * t * e.y, tx: dx / d, ty: dy / d });
      }
      from = e;
    }
    lineSamples(out, from, points[points.length - 1]);
    return out;
  }
  function cubicSamples(p0, p1, outSide, inSide) {
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const h = Math.min(115, Math.max(30, len * 0.42));
    const c0 = { x: p0.x + NORMAL[outSide][0] * h, y: p0.y + NORMAL[outSide][1] * h };
    const c1 = { x: p1.x + NORMAL[inSide][0] * h, y: p1.y + NORMAL[inSide][1] * h };
    const n = Math.max(16, Math.round(len / 7));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const m = 1 - t;
      const dx = 3 * m * m * (c0.x - p0.x) + 6 * m * t * (c1.x - c0.x) + 3 * t * t * (p1.x - c1.x);
      const dy = 3 * m * m * (c0.y - p0.y) + 6 * m * t * (c1.y - c0.y) + 3 * t * t * (p1.y - c1.y);
      const d = Math.hypot(dx, dy) || 1;
      out.push({
        x: m * m * m * p0.x + 3 * m * m * t * c0.x + 3 * m * t * t * c1.x + t * t * t * p1.x,
        y: m * m * m * p0.y + 3 * m * m * t * c0.y + 3 * m * t * t * c1.y + t * t * t * p1.y,
        tx: dx / d,
        ty: dy / d
      });
    }
    return out;
  }
  function drawRoute(job) {
    const { points, style } = job;
    const p0 = points[0];
    const p1 = points[points.length - 1];
    const others = job.rects.filter((r) => r.id !== job.from.id && r.id !== job.to.id);
    const own = job.rects.filter((r) => r.id === job.from.id || r.id === job.to.id);
    const clear = (s) => pathClear(s, others, 5) && pathClear(s, own, 1, pointInShape);
    if (points.length === 2) return roundedSamples(points, 0);
    if (style === "straight") {
      const direct = [];
      lineSamples(direct, p0, p1);
      if (clear(direct)) return direct;
    }
    if (style === "curved") {
      if (points.length <= 4) {
        const soft = cubicSamples(p0, p1, job.outSide, job.inSide);
        if (clear(soft)) return soft;
      }
      for (const r of [34, 22, 12]) {
        const s = roundedSamples(points, r);
        if (clear(s)) return s;
      }
    }
    return roundedSamples(points, 8);
  }
  function toGeometry(job) {
    const samples = drawRoute(job);
    const cumLen = new Float64Array(samples.length);
    for (let i = 1; i < samples.length; i++) {
      cumLen[i] = cumLen[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
    }
    const totalLen = Math.max(1, cumLen[samples.length - 1]);
    let mid = 0;
    while (mid < samples.length - 1 && cumLen[mid] < totalLen / 2) mid++;
    const last = samples[samples.length - 1];
    return {
      routed: true,
      route: job.points,
      outSide: job.outSide,
      inSide: job.inSide,
      p0: samples[0],
      p1: last,
      cp: samples[mid],
      cubicCp1: null,
      cubicCp2: null,
      curveHandlePt: { x: samples[mid].x, y: samples[mid].y },
      waypoints: samples,
      tipAngle: Math.atan2(last.ty, last.tx),
      samples,
      cumLen,
      totalLen,
      labelPt: samples[mid],
      labelBox: null,
      gapStartDist: -1,
      gapEndDist: -1
    };
  }
  function pinnedSide(binding, rect, other) {
    if (!binding || binding.auto || binding.pin || binding.lockSide || binding.coreCenter) return null;
    const normal = NORMAL[binding.side];
    if (!normal) return null;
    const dx = other.cx - rect.cx;
    const dy = other.cy - rect.cy;
    const facing = (dx * normal[0] + dy * normal[1]) / (Math.hypot(dx, dy) || 1);
    return facing > -0.16 ? binding.side : null;
  }
  function routeScene(elements, { movingIds = null, nativeGeometry = null, settled = null, quick = false } = {}) {
    const result = /* @__PURE__ */ new Map();
    const map = new Map(elements.filter(Boolean).map((e) => [e.id, e]));
    const rects = elements.filter(isBox).map(toRect);
    const rectOf = new Map(rects.map((r) => [r.id, r]));
    const moving = movingIds && movingIds.size > 0 ? movingIds : null;
    const active = new Set(moving || []);
    if (moving && settled) {
      for (const el of elements) {
        const ends = el?.type === "arrow" ? [el.startBinding?.elementId, el.endBinding?.elementId] : [];
        if (ends.some((id) => moving.has(id))) ends.forEach((id) => active.add(id));
      }
    }
    const jobs = [];
    const kept = zoneBorders(elements);
    let spanX = 0;
    let spanY = 0;
    for (const el of elements) {
      if (!el || el.type !== "arrow") continue;
      const from = rectOf.get(el.startBinding?.elementId);
      const to = rectOf.get(el.endBinding?.elementId);
      if (!from || !to || from === to || overlaps(from, to)) continue;
      spanX += Math.abs(to.cx - from.cx);
      spanY += Math.abs(to.cy - from.cy);
      const old = settled?.get(el.id);
      if (moving && old?.route && !active.has(from.id) && !active.has(to.id)) {
        result.set(el.id, old);
        kept.push(...toSegments(old.route));
        continue;
      }
      const attached = !moving || moving.has(from.id) || moving.has(to.id);
      const around = rects.filter(
        (r) => r === from || r === to || !overlaps(r, from) && !overlaps(r, to) && (attached || !moving.has(r.id))
      );
      if (el.avoidIds?.length) {
        around.forEach((r, i) => {
          if (r !== from && r !== to && el.avoidIds.includes(r.id)) around[i] = widen(r, from, to);
        });
      }
      const style = el.curveType === "elbow" || el.curveType === "straight" ? el.curveType : "curved";
      const bent = style !== "straight" && !el.startBinding.lockSide && Math.abs(Number(el.curveOffset) || 0) >= MANUAL_BEND;
      jobs.push({ id: el.id, el, bent, from, to, rects: around, style, pinOut: pinnedSide(el.startBinding, from, to), pinIn: pinnedSide(el.endBinding, to, from), mustOut: NORMAL[el.startBinding.pin] ? el.startBinding.pin : null, mustIn: NORMAL[el.endBinding.pin] ? el.endBinding.pin : null });
    }
    if (jobs.length === 0) return result;
    const vertical = spanY > spanX;
    for (const job of jobs) {
      job.flow = flowSides(job.from, job.to, vertical);
      job.dist = Math.abs(job.to.cx - job.from.cx) + Math.abs(job.to.cy - job.from.cy);
    }
    const ordered = [...jobs].sort((a, b) => a.dist - b.dist);
    const load = /* @__PURE__ */ new Map();
    const bump = (id, side, end) => {
      const k = `${id}|${side}`;
      if (!load.has(k)) load.set(k, { out: 0, in: 0 });
      load.get(k)[end]++;
    };
    const sideCost = (rect, side, end, flowSide, pin) => {
      const l = load.get(`${rect.id}|${side}`) || { out: 0, in: 0 };
      const mixed = end === "out" ? l.in : l.out;
      return (side === (pin || flowSide) ? 0 : OFF_FLOW_COST) + (pin && pin !== side ? PINNED_SIDE_COST : 0) + (l.out + l.in) * BUSY_SIDE_COST + (mixed ? MIXED_SIDE_COST : 0);
    };
    let used = [...kept];
    for (const job of ordered) {
      const portsFor = (c) => {
        const make = (rect, end, flowSide, pin, must) => SIDES.filter((side) => !must || side === must).map((side) => {
          const at = sideCenter(rect, side);
          return { side, at, cost: sideCost(rect, side, end, flowSide, pin), point: portPoint(rect, side, at), stub: stubEnd(rect, side, at, c) };
        });
        return { starts: make(job.from, "out", job.flow.out, job.pinOut, job.mustOut), goals: make(job.to, "in", job.flow.in, job.pinIn, job.mustIn) };
      };
      const res = findPath(job, portsFor, used);
      job.outSide = res.start.side;
      job.inSide = res.goal.side;
      job.points = res.points;
      bump(job.from.id, job.outSide, "out");
      bump(job.to.id, job.inSide, "in");
      used.push(...toSegments(res.points));
    }
    assignSlots(ordered);
    used = [...kept];
    for (const job of ordered) {
      const portsFor = (c) => ({
        starts: [{ side: job.outSide, at: job.outAt, cost: 0, point: portPoint(job.from, job.outSide, job.outAt), stub: stubEnd(job.from, job.outSide, job.outAt, c) }],
        goals: [{ side: job.inSide, at: job.inAt, cost: 0, point: portPoint(job.to, job.inSide, job.inAt), stub: stubEnd(job.to, job.inSide, job.inAt, c) }]
      });
      const res = findPath(job, portsFor, used);
      job.points = res.points;
      used.push(...toSegments(res.points));
    }
    straightenJogs(ordered);
    spreadLanes(ordered, kept);
    if (!moving && !quick) untangle(ordered, kept);
    for (const job of ordered) result.set(job.id, job.bent && nativeGeometry && bentGeometry(job, nativeGeometry, map) || toGeometry(job));
    return result;
  }
  function bentGeometry(job, nativeGeometry, map) {
    const { el, from, to } = job;
    const others = job.rects.filter((r) => r !== from && r !== to);
    const aim = (binding, rect, side, at) => {
      if (!binding.auto) return binding;
      const p = portPoint(rect, side, at);
      return { ...binding, side, focusAngle: Math.atan2(p.y - rect.cy, p.x - rect.cx) };
    };
    const g = nativeGeometry(
      { ...el, startBinding: aim(el.startBinding, from, job.outSide, job.outAt), endBinding: aim(el.endBinding, to, job.inSide, job.inAt) },
      map
    );
    return g?.samples && pathClear(g.samples, others, 2) && pathClear(g.samples, [from, to], -3, pointInShape) ? g : null;
  }
  function widen(r, from, to) {
    const gap = (o) => Math.max(o.x - r.r, r.x - o.r, o.y - r.b, r.y - o.b);
    const m = Math.max(0, Math.min(AVOID_MARGIN, gap(from) - 14, gap(to) - 14));
    return { ...r, x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m, r: r.r + m, b: r.b + m };
  }

  // src/drawing-plan.mjs
  var TEXTLIKE = /* @__PURE__ */ new Set(["text"]);
  var BOXES = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
  var TRAVEL = { box: 0.35, arrow: 0.15 };
  var DRAW = { box: 1, arrow: 0.6 };
  var SLOWEST_UNIT_MS = 230;
  function outlinePoint(el, t) {
    const { x, y, width: w, height: h } = el;
    const k = Math.min(1, Math.max(0, t));
    if (TEXTLIKE.has(el.type)) return { x: x + w * k, y: y + h * 0.75 };
    if (el.type === "ellipse") {
      const a = k * Math.PI * 2;
      return { x: x + w / 2 + w / 2 * Math.cos(a), y: y + h / 2 + h / 2 * Math.sin(a) };
    }
    if (el.type === "diamond") {
      const c = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2], [x + w / 2, y]];
      const i2 = Math.min(3, Math.floor(k * 4));
      const f2 = k * 4 - i2;
      return { x: c[i2][0] + (c[i2 + 1][0] - c[i2][0]) * f2, y: c[i2][1] + (c[i2 + 1][1] - c[i2][1]) * f2 };
    }
    const r = cornerRadius(el);
    const corner = r * CORNER2;
    const parts = [w - 2 * r, corner, h - 2 * r, corner, w - 2 * r, corner, h - 2 * r, corner];
    let left = k * outlineLength(el);
    let i = 0;
    while (i < 7 && left > parts[i]) left -= parts[i++];
    const f = parts[i] > 0 ? Math.min(1, left / parts[i]) : 0;
    const curve = (a, b, c) => {
      const m = 1 - f;
      return { x: m * m * a[0] + 2 * m * f * b[0] + f * f * c[0], y: m * m * a[1] + 2 * m * f * b[1] + f * f * c[1] };
    };
    const R = x + w;
    const B = y + h;
    switch (i) {
      case 0:
        return { x: x + r + parts[0] * f, y };
      case 1:
        return curve([R - r, y], [R, y], [R, y + r]);
      case 2:
        return { x: R, y: y + r + parts[2] * f };
      case 3:
        return curve([R, B - r], [R, B], [R - r, B]);
      case 4:
        return { x: R - r - parts[4] * f, y: B };
      case 5:
        return curve([x + r, B], [x, B], [x, B - r]);
      case 6:
        return { x, y: B - r - parts[6] * f };
      default:
        return curve([x, y + r], [x, y], [x + r, y]);
    }
  }
  var CORNER2 = 1.6232;
  var cornerRadius = (el) => el.type === "sticky" ? Math.min(6, el.width / 2, el.height / 2) : Math.min(16, el.width / 4, el.height / 4);
  function outlineLength(el) {
    const { width: w, height: h } = el;
    if (TEXTLIKE.has(el.type)) return w;
    if (el.type === "ellipse") {
      const a = w / 2;
      const b = h / 2;
      return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    }
    if (el.type === "diamond") return 4 * Math.hypot(w / 2, h / 2);
    const r = cornerRadius(el);
    return 2 * (w + h) - 8 * r + 4 * CORNER2 * r;
  }
  var holdPoint = (el) => ({ x: el.x + el.width - 12, y: el.y + el.height - 8 });
  function planDrawing(elements, { drawn = [], traced = [], held = null, glideMs = 0, depthOf = () => 0 } = {}) {
    const want = /* @__PURE__ */ new Set([...drawn, ...traced]);
    const isNew = new Set(drawn);
    const boxes = elements.filter((e) => e && BOXES.has(e.type) && want.has(e.id)).sort((a, b) => depthOf(a.id) - depthOf(b.id) || (Math.abs(a.y - b.y) > 16 ? a.y - b.y : a.x - b.x));
    const arrows = elements.filter((e) => e?.type === "arrow" && want.has(e.id));
    const zones = elements.filter((e) => e?.type === "zone" && isNew.has(e.id));
    const waiting = new Set(boxes.map((b) => b.id));
    const left = new Set(arrows);
    const steps = [];
    const drawReadyArrows = () => {
      for (const a of left) {
        if (waiting.has(a.startBinding?.elementId) || waiting.has(a.endBinding?.elementId)) continue;
        left.delete(a);
        steps.push({ id: a.id, kind: "arrow" });
      }
    };
    drawReadyArrows();
    for (const b of boxes) {
      steps.push({ id: b.id, kind: "box" });
      waiting.delete(b.id);
      drawReadyArrows();
    }
    const entries = /* @__PURE__ */ new Map();
    const pen = [];
    let clock = 0;
    if (steps.length === 0 && held) {
      pen.push({ id: held, kind: "hold", start: Math.min(130, glideMs / 2), draw: glideMs - Math.min(130, glideMs / 2) });
      clock = glideMs;
    }
    const budget = Math.min(2300, 1400 + 25 * steps.length);
    const units = steps.reduce((sum, s) => sum + TRAVEL[s.kind] + DRAW[s.kind], 0);
    const unit = Math.min(SLOWEST_UNIT_MS, budget / Math.max(1, units));
    let endMs = clock;
    for (const s of steps) {
      const start = clock + TRAVEL[s.kind] * unit;
      const draw = DRAW[s.kind] * unit;
      pen.push({ ...s, start, draw });
      clock = start + draw;
      if (!isNew.has(s.id)) continue;
      const durationMs = s.kind === "arrow" ? Math.max(draw, 160) : Math.max(draw, 120) + 200;
      entries.set(s.id, { delayMs: start, durationMs, traceMs: Math.max(draw, 120), kind: s.kind === "arrow" ? "arrow" : "node" });
      endMs = Math.max(endMs, start + durationMs);
    }
    for (const z of zones) {
      const inside = boxes.filter((b) => b.x + b.width / 2 >= z.x && b.x + b.width / 2 <= z.x + z.width && b.y + b.height / 2 >= z.y && b.y + b.height / 2 <= z.y + z.height).map((b) => entries.get(b.id)?.delayMs ?? 0);
      const delayMs = inside.length > 0 ? Math.max(0, Math.min(...inside) - 60) : 0;
      entries.set(z.id, { delayMs, durationMs: 360, kind: "zone" });
      endMs = Math.max(endMs, delayMs + 360);
    }
    if (entries.size === 0 && pen.length === 0) return null;
    return { entries, pen, penEndMs: clock, endMs: Math.max(endMs, clock) };
  }
  function penStepAt(plan, ms) {
    let from = 0;
    for (let index = 0; index < plan.pen.length; index++) {
      const s = plan.pen[index];
      if (ms < s.start) return { index, phase: "travel", t: Math.min(1, Math.max(0, (ms - from) / Math.max(1, s.start - from))) };
      if (ms < s.start + s.draw) return { index, phase: "draw", t: (ms - s.start) / s.draw };
      from = s.start + s.draw;
    }
    return { index: plan.pen.length - 1, phase: "done", t: 1 };
  }

  // client/canvas-feel.mjs
  var BOXES2 = /* @__PURE__ */ new Set(["rectangle", "ellipse", "diamond", "sticky", "text"]);
  var FIT_PADDING = 38;
  var PEN_REST_MS = 700;
  var PEN_MEMORY_MS = 8e3;
  var GLOW = { in: 140, hold: 1300, out: 500 };
  var ARROW_LOOKS = ["curveType", "curveOffset", "strokeColor", "strokeStyle", "strokeWidth"];
  var BOX_LOOKS = ["text", "type", "strokeColor", "fillStyle", "strokeStyle", "strokeWidth", "fontFamily", "fontSize", "width", "height"];
  var clamp01 = (v) => Math.min(1, Math.max(0, v));
  var easeOut = (t) => 1 - (1 - t) ** 3;
  var easeInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  var isBox2 = (e) => Boolean(e && BOXES2.has(e.type));
  function installCanvasFeel(win) {
    const st = win.state;
    const nativeFit = win.fitToScreen;
    if (win.__canvasFeel || !st || typeof nativeFit !== "function") return false;
    const clock = () => win.performance.now();
    const reduced = () => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const canAnimate = () => !reduced() && Boolean(win.renderState?.tickFn);
    let safeBottom = 58;
    let glideJustEnded = false;
    function boardBounds(elements) {
      const map = new Map(elements.map((e) => [e.id, e]));
      const box = { x: Infinity, y: Infinity, r: -Infinity, b: -Infinity };
      const add = (x, y) => {
        box.x = Math.min(box.x, x);
        box.y = Math.min(box.y, y);
        box.r = Math.max(box.r, x);
        box.b = Math.max(box.b, y);
      };
      for (const e of elements) {
        if (e.type === "arrow") for (const p of win.getArrowGeometry(e, map)?.samples || []) add(p.x, p.y);
        else if (e.type === "freedraw") for (const p of e.points || [[0, 0]]) add(e.x + p[0], e.y + p[1]);
        else {
          add(e.x, e.type === "zone" ? e.y - 12 : e.y);
          add(e.x + (e.width || 0), e.y + (e.height || 0));
        }
      }
      return Number.isFinite(box.x) ? box : null;
    }
    function view() {
      const rect = win.document?.getElementById?.("canvasStage")?.getBoundingClientRect?.();
      const width = rect?.width || win.innerWidth || 1280;
      const height = rect?.height || win.innerHeight || 800;
      const sidebar = win.document?.getElementById?.("leftSidebar");
      const open = sidebar?.classList && !sidebar.classList.contains("collapsed") && win.getComputedStyle?.(sidebar)?.display !== "none";
      const header = win.document?.getElementById?.("topHeaderBar")?.getBoundingClientRect?.().bottom || 0;
      return {
        width,
        height,
        left: 64,
        // tool rail
        right: open && width > 600 ? 236 : 0,
        // on a phone the open inspector lies over the board
        top: Math.max(64, header + 12),
        bottom: Math.max(58, safeBottom)
      };
    }
    const settled = () => st.layoutAnim?.finalElements || st.elements;
    function fitTarget(elements) {
      const b = boardBounds(elements);
      if (!b) return null;
      const v = view();
      const w = Math.max(120, b.r - b.x + FIT_PADDING * 2);
      const h = Math.max(120, b.b - b.y + FIT_PADDING * 2);
      const roomW = Math.max(160, v.width - v.left - v.right - (v.width <= 480 ? 16 : 80));
      const roomH = Math.max(120, v.height - v.top - v.bottom);
      const zoom = Math.max(0.12, Math.min(1.35, roomW / w, roomH / h));
      return {
        zoom,
        scrollX: (v.left + (v.width - v.left - v.right) / 2) / zoom - (b.x + b.r) / 2,
        scrollY: (v.top + roomH / 2) / zoom - (b.y + b.b) / 2
      };
    }
    function pointCamera(target, animate, durationMs = 280) {
      if (!target) return;
      if (animate && canAnimate()) {
        win.animateCameraTo(target.zoom, target.scrollX, target.scrollY, durationMs);
        return;
      }
      st.cameraAnim = null;
      Object.assign(st, target);
      win.syncZoomReadout?.();
      win.markStaticDirty?.(false);
    }
    win.fitToScreen = (opts = {}) => {
      if (tour) return;
      const snap = glideJustEnded && !opts?.animate;
      glideJustEnded = false;
      if (snap) return;
      if (st.elements.length === 0) nativeFit(opts);
      else pointCamera(fitTarget(settled()), Boolean(opts?.animate), opts?.durationMs);
    };
    function isHidden() {
      const b = boardBounds(settled());
      if (!b) return false;
      const v = view();
      const cam = st.cameraAnim ? { zoom: st.cameraAnim.toZoom, scrollX: st.cameraAnim.toScrollX, scrollY: st.cameraAnim.toScrollY } : st;
      const x = (wx) => (wx + cam.scrollX) * cam.zoom;
      const y = (wy) => (wy + cam.scrollY) * cam.zoom;
      return x(b.x) < v.left || x(b.r) > v.width - v.right || y(b.y) < v.top - 8 || y(b.b) > v.height - v.bottom;
    }
    function showAll(animate = true) {
      if (!tour && !win.__mcpUserCameraMoved && isHidden()) win.fitToScreen({ animate });
    }
    let tour = null;
    function tourTarget(el) {
      const v = view();
      const b = boardBounds(st.elements);
      const fit = fitTarget(st.elements);
      const roomW = v.width - v.left - v.right;
      const roomH = v.height - v.top - v.bottom;
      const zoom = Math.max(fit.zoom, Math.min(1.25, roomW / (el.width * 1.5), roomH / (el.height * 2.5)));
      const axis = (from, to, at, room) => {
        const half = room / zoom / 2;
        const lo = from - FIT_PADDING + half;
        const hi = to + FIT_PADDING - half;
        return lo > hi ? (from + to) / 2 : Math.min(hi, Math.max(lo, at));
      };
      const x = axis(b.x, b.r, el.x + el.width / 2, roomW);
      const y = axis(b.y, b.b, el.y + el.height / 2, roomH);
      return { zoom, scrollX: (v.left + roomW / 2) / zoom - x, scrollY: (v.top + roomH / 2) / zoom - y };
    }
    function softenCamera() {
      const anim = st.cameraAnim;
      if (!anim) return;
      const started = anim.startMs;
      const length = anim.durationMs;
      Object.defineProperty(anim, "startMs", {
        get() {
          const now = clock();
          if (now - started >= length) return started - length;
          const wanted = easeInOut(clamp01((now - started) / length));
          return now - length * (1 - Math.cbrt(1 - wanted));
        }
      });
    }
    function tourVisit(id, arrowIds = []) {
      const el = st.elements.find((e) => e.id === id);
      if (!isBox2(el)) return false;
      stopPen();
      if (st.drawInAnim) {
        st.drawInAnim = null;
        win.markStaticDirty?.();
      }
      const now = clock();
      tour = { id, since: now, before: tour?.id ?? null, start: tour?.start ?? now };
      fading = null;
      const target = tourTarget(el);
      const far = Math.hypot(target.scrollX - st.scrollX, target.scrollY - st.scrollY) * target.zoom;
      pointCamera(target, true, Math.round(Math.min(1100, 650 + far * 0.6)));
      softenCamera();
      if (canAnimate()) {
        for (const arrowId of arrowIds) {
          const arrow = st.elements.find((e) => e.id === arrowId);
          if (!arrow) continue;
          const color = arrow.strokeColor || "#0070f3";
          for (let k = 0; k < 3; k++) st.activePulses.push({ id: `tour-${arrowId}-${now}-${k}`, arrowId, progress: -k * 0.14, speed: 1.35, color, createdAt: now / 1e3 });
        }
      }
      win.markInteractiveDirty?.();
      startLoop();
      return true;
    }
    let fading = null;
    function tourEnd({ fit = true } = {}) {
      if (!tour) return;
      fading = { ...tour, end: clock() };
      tour = null;
      if (fit) {
        win.fitToScreen({ animate: true, durationMs: 1e3 });
        softenCamera();
      }
      win.markInteractiveDirty?.();
      startLoop();
    }
    function drawSpotlight(ctx, map, canvasBg) {
      const light = tour || fading;
      if (!light) return;
      const now = clock();
      const ramp = (since, ms) => reduced() ? 1 : clamp01((now - since) / ms);
      const strength = light.end !== void 0 ? 1 - ramp(light.end, 500) : ramp(light.start, 500);
      if (light.end !== void 0 && strength <= 0) {
        fading = null;
        return;
      }
      const v = view();
      ctx.save();
      ctx.globalAlpha = 0.62 * strength;
      ctx.fillStyle = canvasBg;
      ctx.fillRect(-st.scrollX - 2, -st.scrollY - 2, v.width / st.zoom + 4, v.height / st.zoom + 4);
      ctx.restore();
      const arrived = ramp(light.since, 450);
      for (const [id, k] of [[light.before, 1 - arrived], [light.id, arrived]]) {
        const el = map.get(id);
        if (!el || k <= 0) continue;
        ctx.save();
        ctx.globalAlpha = k * strength;
        win.drawStaticElement(ctx, el, { canvasBg, skipAura: true });
        win.drawElementText(ctx, el, { canvasBg });
        ctx.restore();
        drawGlow(ctx, el, canvasBg, k * strength);
      }
    }
    function followGlide(anim) {
      const finalById = new Map(anim.finalElements.map((e) => [e.id, e]));
      const finalize = anim.finalizeBindings;
      anim.sizes = [];
      for (const el of st.elements) {
        const to = finalById.get(el.id);
        if (!to || el.type === "arrow" || to.width === el.width && to.height === el.height) continue;
        anim.sizes.push({ el, fromW: el.width, fromH: el.height, to });
      }
      anim.finalizeBindings = () => {
        finalize?.();
        for (const s of anim.sizes) Object.assign(s.el, { width: s.to.width, height: s.to.height });
        glideJustEnded = true;
        Promise.resolve().then(() => {
          glideJustEnded = false;
        });
      };
      startLoop();
    }
    function glideFrom(seen) {
      const targets = /* @__PURE__ */ new Map();
      let farthest = 0;
      let held = null;
      const finalElements = JSON.parse(JSON.stringify(st.elements));
      for (const el of st.elements) {
        const was = seen.get(el.id);
        if (!was || el.type === "arrow" || !Number.isFinite(was.x) || was.x === el.x && was.y === el.y) continue;
        targets.set(el.id, { fromX: was.x, fromY: was.y, toX: el.x, toY: el.y });
        const far = Math.hypot(el.x - was.x, el.y - was.y);
        if (isBox2(el) && far > farthest) {
          farthest = far;
          held = el.id;
        }
      }
      if (targets.size === 0) return null;
      for (const el of st.elements) {
        const t = targets.get(el.id);
        if (!t) continue;
        const was = seen.get(el.id);
        Object.assign(el, { x: t.fromX, y: t.fromY, ...el.type === "zone" ? { width: was.width, height: was.height } : {} });
      }
      const durationMs = Math.round(Math.min(480, 280 + farthest * 0.35));
      const live = st.elements;
      st.layoutAnim = {
        startMs: clock(),
        durationMs,
        targets,
        finalElements,
        finalizeBindings() {
          const byId = new Map(finalElements.map((e) => [e.id, e]));
          for (const el of live) {
            const to = byId.get(el.id);
            if (to && targets.has(el.id)) Object.assign(el, { x: to.x, y: to.y });
          }
          win.ShapeCache?.clear?.();
        }
      };
      followGlide(st.layoutAnim);
      return { held, durationMs };
    }
    let pen = null;
    let penAt = null;
    let penEl = null;
    let penBusy = false;
    let loopId = null;
    function setPenBusy(on) {
      if (penBusy === on) return;
      penBusy = on;
      try {
        api.onPen?.(on);
      } catch {
      }
    }
    function penElement() {
      if (!penEl && win.document?.createElement && win.document.body?.appendChild) {
        penEl = win.document.createElement("div");
        penEl.id = "geminiPen";
        penEl.setAttribute("aria-hidden", "true");
        penEl.innerHTML = '<svg width="30" height="30" viewBox="0 0 30 30"><path class="body" d="M2 28 L6.2 17.4 L20.6 3 A3.4 3.4 0 0 1 25.4 3 L27 4.6 A3.4 3.4 0 0 1 27 9.4 L12.6 23.8 Z"/><path class="tip" d="M2 28 L4.7 21.2 L8.8 25.3 Z"/><path class="band" d="M17.6 6 L24 12.4"/></svg><span>Gemini</span>';
        win.document.body.appendChild(penEl);
      }
      return penEl;
    }
    const toScreen = (p) => ({ x: (p.x + st.scrollX) * st.zoom, y: (p.y + st.scrollY) * st.zoom });
    function spot(step, t) {
      const el = st.elements.find((e) => e.id === step.id);
      if (!el) return null;
      if (step.kind === "hold") return holdPoint(el);
      if (step.kind === "box") return outlinePoint(el, easeInOut(t));
      const g = win.getArrowGeometry(el);
      if (!g?.samples?.length) return null;
      const at = easeInOut(t) * (g.samples.length - 1);
      const i = Math.min(g.samples.length - 1, Math.floor(at));
      const j = Math.min(g.samples.length - 1, i + 1);
      return { x: g.samples[i].x + (g.samples[j].x - g.samples[i].x) * (at - i), y: g.samples[i].y + (g.samples[j].y - g.samples[i].y) * (at - i) };
    }
    function placePen(now) {
      const el = penElement();
      if (!pen || !el) return;
      const ms = now - pen.startMs;
      const { index, phase, t } = penStepAt(pen.plan, ms);
      const step = pen.plan.pen[index];
      let p = spot(step, phase === "travel" ? 0 : phase === "done" ? 1 : t);
      if (!p) return;
      p = toScreen(p);
      let lift = 0;
      if (phase === "travel") {
        const before = index > 0 ? spot(pen.plan.pen[index - 1], 1) : null;
        const from = before ? toScreen(before) : pen.from;
        const k = easeInOut(t);
        p = { x: from.x + (p.x - from.x) * k, y: from.y + (p.y - from.y) * k };
        lift = Math.sin(Math.PI * t) * Math.min(1, Math.hypot(p.x - from.x, p.y - from.y) / 60);
      }
      penAt = { ...p, ms: now };
      el.style.transform = `translate(${(p.x - 2).toFixed(1)}px, ${(p.y - 28 - lift * 7).toFixed(1)}px)`;
      el.classList.toggle("lifted", lift > 0.3);
      el.classList.toggle("dark", Boolean(win.isDarkSurface?.(st.canvasBg)));
      el.classList.add("visible");
    }
    function startPen(plan) {
      const now = clock();
      const v = view();
      const recent = penAt && now - penAt.ms < PEN_MEMORY_MS;
      pen = { plan, startMs: now, from: recent ? { x: penAt.x, y: penAt.y } : { x: v.width / 2, y: v.height - v.bottom / 2 } };
      setPenBusy(true);
      startLoop();
    }
    function stopPen() {
      pen = null;
      penEl?.classList?.remove("visible");
      setPenBusy(false);
    }
    function startLoop() {
      if (loopId === null && typeof win.requestAnimationFrame === "function") loopId = win.requestAnimationFrame(loop);
    }
    function loop() {
      loopId = null;
      const now = clock();
      const glide = st.layoutAnim;
      if (glide?.sizes?.length) {
        const k = easeOut(clamp01((now - glide.startMs) / glide.durationMs));
        for (const s of glide.sizes) Object.assign(s.el, { width: s.fromW + (s.to.width - s.fromW) * k, height: s.fromH + (s.to.height - s.fromH) * k });
      }
      if (pen) {
        const ms = now - pen.startMs;
        placePen(now);
        if (ms >= pen.plan.penEndMs) setPenBusy(false);
        if (ms >= pen.plan.penEndMs + PEN_REST_MS) stopPen();
      }
      if (pen || glide?.sizes?.length || fading && canAnimate()) startLoop();
    }
    const nativeLayer = win.drawAnimatedDrawInLayer;
    if (typeof nativeLayer === "function") {
      win.drawAnimatedDrawInLayer = (ctx, map, geoms, nowMs, canvasBg) => {
        const anim = st.drawInAnim;
        if (!anim?.byKind) return nativeLayer(ctx, map, geoms, nowMs, canvasBg);
        const all = anim.entries;
        try {
          anim.entries = anim.byKind.zone;
          nativeLayer(ctx, map, geoms, nowMs, canvasBg);
          for (const [id, entry] of anim.byKind.node) drawBoxIn(ctx, map.get(id), entry, nowMs - anim.startMs, canvasBg);
          anim.entries = anim.byKind.arrow;
          nativeLayer(ctx, map, geoms, nowMs, canvasBg);
        } finally {
          anim.entries = all;
        }
      };
    }
    function drawBoxIn(ctx, el, entry, elapsed, canvasBg) {
      if (!el || elapsed < entry.delayMs) return;
      const traced = clamp01((elapsed - entry.delayMs) / entry.traceMs);
      const body = easeOut(clamp01((elapsed - entry.delayMs - entry.traceMs * 0.55) / (entry.durationMs - entry.traceMs * 0.55)));
      if (body < 1 && el.type !== "text") {
        const len = outlineLength(el);
        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = win.resolveStrokeColor(el.strokeColor, canvasBg);
        ctx.lineWidth = Number(el.strokeWidth) || 2.2;
        ctx.globalAlpha = 1 - body ** 3;
        ctx.setLineDash([Math.max(0.01, len * easeInOut(traced)), len * 2]);
        ctx.stroke(win.ShapeCache.get(el).fillPath);
        ctx.restore();
      }
      if (body > 0) {
        ctx.save();
        ctx.globalAlpha = body;
        win.drawStaticElement(ctx, el, { canvasBg, skipAura: true });
        win.drawElementText(ctx, el, { canvasBg });
        ctx.restore();
      }
    }
    function startDrawing(plan) {
      if (plan.entries.size === 0) return;
      const byKind = { zone: /* @__PURE__ */ new Map(), node: /* @__PURE__ */ new Map(), arrow: /* @__PURE__ */ new Map() };
      for (const [id, entry] of plan.entries) byKind[entry.kind].set(id, entry);
      st.drawInAnim = { startMs: clock(), entries: plan.entries, endMs: plan.endMs + 60, targetSet: new Set(plan.entries.keys()), byKind };
      win.markStaticDirty?.(false);
    }
    const glows = /* @__PURE__ */ new Map();
    function drawGlow(ctx, el, canvasBg, strength) {
      const color = win.isDarkSurface?.(canvasBg) ? "#ffab8c" : "#d4471b";
      ctx.save();
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 26;
      ctx.lineJoin = "round";
      ctx.globalAlpha = 0.85 * strength;
      ctx.lineWidth = (Number(el.strokeWidth) || 2.2) + 2.5;
      if (el.type === "text") ctx.strokeRect(el.x - 6, el.y - 4, el.width + 12, el.height + 8);
      else ctx.stroke(win.ShapeCache.get(el).fillPath);
      ctx.restore();
    }
    const nativeAuras = win.drawDynamicNodeAuras;
    const nativeContinuous = win.needsContinuousAnimation;
    if (typeof nativeAuras === "function") {
      win.drawDynamicNodeAuras = (ctx, map, vb, canvasBg) => {
        drawSpotlight(ctx, map, canvasBg);
        nativeAuras(ctx, map, vb, canvasBg);
        const now = clock();
        for (const [id, since] of glows) {
          const el = map.get(id);
          const age = now - since;
          if (!el || age > GLOW.in + GLOW.hold + GLOW.out) {
            glows.delete(id);
            continue;
          }
          const strength = age < GLOW.in ? age / GLOW.in : 1 - clamp01((age - GLOW.in - GLOW.hold) / GLOW.out);
          drawGlow(ctx, el, canvasBg, strength);
        }
      };
    }
    if (typeof nativeContinuous === "function") {
      win.needsContinuousAnimation = (geoms) => nativeContinuous(geoms) || (glows.size > 0 || tour || fading) && !win.renderState?.isHidden;
    }
    let voiceEnabled = false;
    const nativeOverlay = win.drawInteractiveOverlay;
    if (typeof nativeOverlay === "function") {
      win.drawInteractiveOverlay = (...args) => {
        if (!voiceEnabled || st.elements.length > 0 || st.drag) return nativeOverlay(...args);
        st.drag = { mode: "none" };
        try {
          return nativeOverlay(...args);
        } finally {
          st.drag = null;
        }
      };
    }
    const arrowLook = (e) => JSON.stringify([ARROW_LOOKS.map((k) => e[k] ?? null), e.avoidIds || [], e.startBinding?.pin, e.endBinding?.pin, e.startBinding?.elementId, e.endBinding?.elementId]);
    const boxLook = (e) => JSON.stringify(BOX_LOOKS.map((k) => e[k] ?? null));
    const api = {
      onPen: null,
      reduced,
      followGlide(anim) {
        pointCamera(fitTarget(anim.finalElements), true, anim.durationMs);
        followGlide(anim);
      },
      /** Shows an edit. `seen` maps ids to elements as they were on screen; st.elements is already final. */
      show(seen, { addedIds = [], fit = false, animate = true, pen: usePen = true } = {}) {
        st.drawInAnim = null;
        glideJustEnded = false;
        stopPen();
        if (fit) win.fitToScreen({ animate });
        else showAll(animate);
        if (!animate || !canAnimate()) return;
        const drawn = new Set(addedIds);
        const traced = [];
        const moving = /* @__PURE__ */ new Set();
        for (const e of st.elements) {
          const was = seen.get(e.id);
          if (was && isBox2(e) && (was.x !== e.x || was.y !== e.y)) moving.add(e.id);
        }
        for (const e of st.elements) {
          const was = seen.get(e.id);
          if (!was || drawn.has(e.id)) continue;
          if (isBox2(e) && boxLook(was) !== boxLook(e)) traced.push(e.id);
          if (e.type !== "arrow" || arrowLook(was) === arrowLook(e)) continue;
          if (!moving.has(e.startBinding?.elementId) && !moving.has(e.endBinding?.elementId)) drawn.add(e.id);
        }
        const glide = glideFrom(seen);
        if (!usePen) return;
        const depths = win.computeGraphDepths?.(st.elements)?.nodeDepths;
        const plan = planDrawing(settled(), {
          drawn: [...drawn],
          traced,
          held: glide?.held || null,
          glideMs: glide?.durationMs || 0,
          depthOf: (id) => depths?.get(id) || 0
        });
        if (!plan) return;
        startDrawing(plan);
        if (plan.pen.length > 0) startPen(plan);
      },
      /** The pen points at the board while a voice Tidy runs. */
      hold(anim) {
        if (!canAnimate() || !anim) return;
        const far = [...anim.targets].map(([id, t]) => ({ id, d: Math.hypot(t.toX - t.fromX, t.toY - t.fromY) })).sort((a, b) => b.d - a.d)[0];
        if (far?.d > 1) startPen(planDrawing(st.elements, { held: far.id, glideMs: anim.durationMs }));
      },
      glow(ids) {
        const now = clock();
        for (const id of ids) if (isBox2(st.elements.find((e) => e.id === id))) glows.set(id, now);
        if (glows.size > 0) win.markInteractiveDirty?.();
      },
      setVoiceEnabled(enabled) {
        if (enabled === voiceEnabled) return;
        voiceEnabled = enabled;
        if (!enabled) {
          stopPen();
          glows.clear();
          safeBottom = 0;
        }
        win.markInteractiveDirty?.();
      },
      setSafeBottom(px) {
        const next = Math.max(0, Math.round(Number(px) || 0));
        if (next === safeBottom) return;
        safeBottom = next;
        showAll();
      },
      showAll,
      stopPen,
      get touring() {
        return Boolean(tour);
      },
      tourVisit,
      tourEnd
    };
    win.__canvasFeel = api;
    return true;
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
  var VALID_CURVES = /* @__PURE__ */ new Set(["curved", "elbow", "straight"]);
  var ZONE_PAD = { x: 28, top: 32, bottom: 20 };
  function isBoxElement(el) {
    return Boolean(el && VALID_NODE_TYPES.has(el.type));
  }
  function toIdSet(raw) {
    return raw instanceof Set ? raw : new Set(raw || []);
  }
  function normalizeCurveType(raw, fallback = "curved") {
    const s = String(raw || "").trim().toLowerCase();
    if (VALID_CURVES.has(s)) return s;
    if (s === "orthogonal" || s === "step" || s === "right-angle") return "elbow";
    if (s === "line" || s === "direct") return "straight";
    return fallback;
  }
  function angleToSide(angle) {
    const deg = angle * 180 / Math.PI;
    if (deg >= -45 && deg <= 45) return "right";
    if (deg > 45 && deg < 135) return "bottom";
    if (deg < -45 && deg > -135) return "top";
    return "left";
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
  function routeAllArrows(elements, { movedIds = null, clearPins = false } = {}) {
    const nodeMap = new Map(elements.filter(isBoxElement).map((n) => [n.id, n]));
    for (const el of elements) {
      if (!el || el.type !== "arrow") continue;
      const fromEl = nodeMap.get(el.startBinding?.elementId);
      const toEl = nodeMap.get(el.endBinding?.elementId);
      if (!fromEl || !toEl || fromEl.id === toEl.id) continue;
      const savedByOldRouter = el.startBinding.lockSide || el.endBinding.lockSide;
      if (movedIds && !movedIds.has(fromEl.id) && !movedIds.has(toEl.id) && !savedByOldRouter) continue;
      const pins = clearPins ? [] : [el.startBinding.pin, el.endBinding.pin];
      Object.assign(el, arrowEnds(fromEl, toEl), { curveType: normalizeCurveType(el.curveType, "curved"), curveOffset: 0 });
      if (pins[0]) el.startBinding.pin = pins[0];
      if (pins[1]) el.endBinding.pin = pins[1];
      el.versionNonce = (el.versionNonce || 1) + 1;
    }
  }
  function arrowEnds(fromEl, toEl) {
    const fc = { x: fromEl.x + (fromEl.width || 160) / 2, y: fromEl.y + (fromEl.height || 70) / 2 };
    const tc = { x: toEl.x + (toEl.width || 160) / 2, y: toEl.y + (toEl.height || 70) / 2 };
    const aOut = Math.atan2(tc.y - fc.y, tc.x - fc.x);
    const aIn = Math.atan2(fc.y - tc.y, fc.x - tc.x);
    return {
      x: Math.round(fc.x),
      y: Math.round(fc.y),
      x2: Math.round(tc.x),
      y2: Math.round(tc.y),
      startBinding: { elementId: fromEl.id, focusAngle: aOut, side: angleToSide(aOut), gap: 5, auto: true },
      endBinding: { elementId: toEl.id, focusAngle: aIn, side: angleToSide(aIn), gap: 5, auto: true }
    };
  }
  function computeZoneBounds(memberNodes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of memberNodes) {
      minX = Math.min(minX, m.x);
      minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + (m.width || 160));
      maxY = Math.max(maxY, m.y + (m.height || 70));
    }
    return {
      x: Math.round(minX - ZONE_PAD.x),
      y: Math.round(minY - ZONE_PAD.top),
      width: Math.round(maxX - minX + ZONE_PAD.x * 2),
      height: Math.round(maxY - minY + ZONE_PAD.top + ZONE_PAD.bottom)
    };
  }
  function refitZones(elements = []) {
    const boxes = elements.filter(isBoxElement);
    const nodeMap = new Map(boxes.map((n) => [n.id, n]));
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      if (!el || el.type !== "zone") continue;
      let members = [];
      if (Array.isArray(el.memberIds)) {
        members = el.memberIds.map((id) => nodeMap.get(id)).filter(Boolean);
        if (members.length === 0) {
          elements.splice(i, 1);
          continue;
        }
      } else {
        const zx = el.x || 0;
        const zy = el.y || 0;
        const zw = el.width || 0;
        const zh = el.height || 0;
        members = boxes.filter((n) => {
          const cx = n.x + (n.width || 160) / 2;
          const cy = n.y + (n.height || 70) / 2;
          return cx >= zx && cx <= zx + zw && cy >= zy && cy <= zy + zh;
        });
        if (members.length === 0) continue;
      }
      el.memberIds = members.map((m) => m.id);
      Object.assign(el, computeZoneBounds(members));
      el.versionNonce = (el.versionNonce || 1) + 1;
    }
  }

  // client/canvas-router.mjs
  var CACHED_SCENES = 4;
  var LAYOUT_FIELDS = ["x", "y", "width", "height", "x2", "y2", "memberIds", "curveOffset", "startBinding", "endBinding"];
  function movingIdsOf(state) {
    if (state?.drag?.mode === "move") return new Set(state.drag.initialPositions?.keys?.() || []);
    if (state?.splitTargetArrowId) return new Set(state.selectedIds || []);
    return null;
  }
  function sceneKey(elements, movingIds, skipMoving = false) {
    let key = "";
    for (const e of elements) {
      if (!e) continue;
      if (e.type === "arrow") {
        const s = e.startBinding;
        const t = e.endBinding;
        if (s?.pin || t?.pin || e.avoidIds?.length) key += `p${s?.pin},${t?.pin},${e.avoidIds};`;
        if (!s?.elementId || !t?.elementId) continue;
        key += `a${e.id},${s.elementId},${s.side},${s.auto ? 1 : 0}${s.lockSide ? 1 : 0},${t.elementId},${t.side},${t.auto ? 1 : 0}${t.lockSide ? 1 : 0},${e.curveType},${e.curveOffset || 0},${e.curveOffset && `${s.focusAngle},${t.focusAngle}` || ""};`;
      } else if (e.type === "zone") {
        if (!skipMoving) key += `z${e.x},${e.y},${e.width},${e.height};`;
      } else if (isBoxElement(e) && !(skipMoving && movingIds.has(e.id))) {
        key += `b${e.id},${e.type},${e.x},${e.y},${e.width},${e.height};`;
      }
    }
    return movingIds ? `${key}|${[...movingIds].join()}` : key;
  }
  function installCanvasRouter(win) {
    const nativeGeometry = win.getArrowGeometry;
    const nativeShaft = win.drawArrowShaft;
    const nativeSvgPath = win.buildArrowSvgPathD;
    if (win.__arrowRouterInstalled || typeof nativeGeometry !== "function") return false;
    win.__arrowRouterInstalled = true;
    const cache = /* @__PURE__ */ new Map();
    let lastMap = null;
    let lastVersion = null;
    let lastRoutes = null;
    let lastQuick = false;
    let drag = null;
    function routesFor(map, quick = Boolean(win.state?.layoutAnim)) {
      const version = win.renderState?.sceneVersion;
      if (map === lastMap && version !== void 0 && version === lastVersion && quick === lastQuick) return lastRoutes;
      const elements = [...map.values()];
      const movingIds = movingIdsOf(win.state);
      const scene = sceneKey(elements, movingIds);
      const key = quick ? `quick ${scene}` : scene;
      let routes = cache.get(scene) || cache.get(key);
      if (!routes) {
        const dragKey = movingIds ? sceneKey(elements, movingIds, true) : null;
        const settled = dragKey && drag?.key === dragKey ? drag.routes : null;
        routes = routeScene(elements, { movingIds, nativeGeometry, settled, quick });
        if (!dragKey) drag = null;
        else if (!settled) drag = { key: dragKey, routes };
        if (cache.size >= CACHED_SCENES) cache.delete(cache.keys().next().value);
        cache.set(key, routes);
      }
      lastMap = map;
      lastVersion = version;
      lastRoutes = routes;
      lastQuick = quick;
      return routes;
    }
    win.getArrowGeometry = function getRoutedArrowGeometry(el, elementsMap = null, { quick } = {}) {
      const map = elementsMap || new Map((win.state?.elements || []).map((e) => [e.id, e]));
      const native = nativeGeometry(el, map);
      try {
        const routed = map.get(el.id) === el ? routesFor(map, quick).get(el.id) : null;
        return routed ? { ...native, ...routed } : native;
      } catch (err) {
        console.error("[excaliflow-live] arrow routing failed, using the default path:", err);
        return native;
      }
    };
    const asWaypoints = (el, geom) => geom?.routed ? { ...el, curveType: "elbow" } : el;
    if (nativeShaft) win.drawArrowShaft = (ctx, el, geom, opts) => nativeShaft(ctx, asWaypoints(el, geom), geom, opts);
    if (nativeSvgPath) win.buildArrowSvgPathD = (el, geom, ...rest) => nativeSvgPath(asWaypoints(el, geom), geom, ...rest);
    win.tidyFlowLayout = (opts = {}) => tidy(win, opts);
    return true;
  }
  function tidy(win, opts) {
    const st = win.state;
    const live = st.elements;
    if (live.filter(isBoxElement).length < 2) return false;
    if (st.layoutAnim) return false;
    if (opts.recordHistory !== false) win.pushHistory?.();
    const next = JSON.parse(JSON.stringify(live));
    refitZones(next);
    layoutDiagramTopology(next);
    refitZones(next);
    routeAllArrows(next, { clearPins: true });
    const nextById = new Map(next.map((e) => [e.id, e]));
    const finalizeBindings = () => {
      for (const el of st.elements) {
        const target = nextById.get(el.id);
        if (!target) continue;
        for (const field of LAYOUT_FIELDS) if (target[field] !== void 0) el[field] = target[field];
        win.ShapeCache?.invalidate?.(el);
      }
    };
    const feel = win.__canvasFeel;
    if (opts.instant || feel?.reduced() || !win.renderState?.tickFn) {
      finalizeBindings();
      win.fitToScreen?.();
      if (!opts.silent) win.syncUIWithSelection?.({ userEdit: true });
    } else {
      for (const el of live) {
        const target = el.type === "arrow" ? nextById.get(el.id) : null;
        if (target) Object.assign(el, { curveOffset: target.curveOffset, startBinding: target.startBinding, endBinding: target.endBinding });
      }
      const targets = new Map(
        live.filter(isBoxElement).map((el) => [el.id, { fromX: el.x, fromY: el.y, toX: nextById.get(el.id).x, toY: nextById.get(el.id).y }])
      );
      st.layoutAnim = { startMs: win.performance.now(), durationMs: feel ? 420 : 260, targets, finalizeBindings, finalElements: next };
      feel?.followGlide(st.layoutAnim);
      if (opts.pen) feel?.hold(st.layoutAnim);
      win.markStaticDirty?.(true);
    }
    if (!opts.silent) win.showToast?.("Tidied (\u21E7\u2318L)");
    return true;
  }
  if (typeof window !== "undefined") {
    installCanvasRouter(window);
    installCanvasFeel(window);
  }
})();
//# sourceMappingURL=canvas-router.bundle.js.map
