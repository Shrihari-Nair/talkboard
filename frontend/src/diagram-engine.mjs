// Layout and arrow ends, used when boxes are tidied or dragged by hand and by the agent's tools.
// Deciding what to draw or change is the agent's job: see backend/diagram.py.

import { arrangeGraph, layersOf } from './graph-layout.mjs';

const VALID_NODE_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'sticky', 'text']);
const VALID_CURVES = new Set(['curved', 'elbow', 'straight']);
const ZONE_PAD = { x: 28, top: 32, bottom: 20 };

export function isBoxElement(el) {
  return Boolean(el && VALID_NODE_TYPES.has(el.type));
}

function toIdSet(raw) {
  return raw instanceof Set ? raw : new Set(raw || []);
}

function normalizeCurveType(raw, fallback = 'curved') {
  const s = String(raw || '').trim().toLowerCase();
  if (VALID_CURVES.has(s)) return s;
  if (s === 'orthogonal' || s === 'step' || s === 'right-angle') return 'elbow';
  if (s === 'line' || s === 'direct') return 'straight';
  return fallback;
}

function angleToSide(angle) {
  const deg = (angle * 180) / Math.PI;
  if (deg >= -45 && deg <= 45) return 'right';
  if (deg > 45 && deg < 135) return 'bottom';
  if (deg < -45 && deg > -135) return 'top';
  return 'left';
}

function inferDirection(nodes, arrows = []) {
  if (nodes.length < 2) return 'LR';
  if (arrows.length > 0) {
    const nodeMap = new Map(nodes.map(n => [n.id, n]));
    let sumDx = 0;
    let sumDy = 0;
    let right = 0;
    let down = 0;
    let count = 0;
    // Long arrows count no more than one step, so the way back to the start of the next row can't outweigh the row.
    const step = d => Math.max(-200, Math.min(200, d));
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
    // Flows advance right or down. Side trips and backward arrows cancel out, so one dragged box can't flip a diagram.
    if (Math.max(right, down) > 40) return down > right ? 'TB' : 'LR';
    if (count > 0 && (sumDx > 10 || sumDy > 10)) {
      return sumDy > sumDx ? 'TB' : 'LR';
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x + (n.width || 160));
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y + (n.height || 70));
  }
  return maxY - minY > (maxX - minX) * 1.15 ? 'TB' : 'LR';
}

/**
 * Lays out boxes along the flow; see graph-layout.mjs. With `opts.targetNodeIds` only those boxes move,
 * and they stay around where they were. Returns each box's layer.
 */
export function layoutDiagramTopology(elements, opts = {}) {
  const scope = opts.targetNodeIds ? toIdSet(opts.targetNodeIds) : null;
  const nodes = elements.filter(e => isBoxElement(e) && (!scope || scope.has(e.id)));
  if (nodes.length === 0) return new Map();
  const arrows = elements.filter(e => e && e.type === 'arrow');
  const zones = elements.filter(e => e && e.type === 'zone' && Array.isArray(e.memberIds)).map(z => z.memberIds);
  const vertical = (opts.direction === 'TB' || opts.direction === 'LR' ? opts.direction : inferDirection(nodes, arrows)) === 'TB';
  const links = arrows.map(a => [a.startBinding?.elementId, a.endBinding?.elementId]).filter(([f, t]) => f && t);
  const roomy = zones.length > 0;
  const at = arrangeGraph({
    nodes: nodes.map(n => ({ id: n.id, width: n.width || 160, height: n.height || 70 })),
    links,
    zones,
    vertical,
    pad: ZONE_PAD,
    gaps: vertical ? { along: roomy ? 108 : 92, across: roomy ? 92 : 72 } : { along: roomy ? 128 : 110, across: roomy ? 78 : 64 }
  });

  const middle = (list, axis, size, fallback) => list.reduce((sum, n) => sum + n[axis] + (n[size] || fallback) / 2, 0) / list.length;
  const placed = scope ? nodes.filter(n => n.x !== 0 || n.y !== 0) : [];
  const spots = nodes.map(n => ({ ...at.get(n.id), width: n.width || 160, height: n.height || 70 }));
  const extent = (axis, size) => (Math.min(...spots.map(p => p[axis])) + Math.max(...spots.map(p => p[axis] + p[size]))) / 2;
  const start = (axis, usual) => (placed.length > 0 ? Math.min(...placed.map(n => n[axis])) : usual) - Math.min(...spots.map(p => p[axis]));
  const dx = vertical ? (placed.length > 0 ? middle(placed, 'x', 'width', 160) : 480) - extent('x', 'width') : start('x', 80);
  const dy = vertical ? start('y', 72) : (placed.length > 0 ? middle(placed, 'y', 'height', 70) : 280) - extent('y', 'height');
  nodes.forEach((n, i) => {
    n.x = Math.round(spots[i].x + dx);
    n.y = Math.round(spots[i].y + dy);
  });
  return layersOf(nodes.map(n => n.id), links);
}

/**
 * Points every bound arrow at its boxes and clears old bends. The drawn path comes from
 * src/arrow-router.mjs, which picks sides itself; `auto` tells it these sides are not a user choice.
 *
 * movedIds: when given, arrows between boxes that did not move keep the bend and sides the user gave them.
 * clearPins: also forget sides asked for by voice (a fresh layout makes them meaningless).
 */
export function routeAllArrows(elements, { movedIds = null, clearPins = false } = {}) {
  const nodeMap = new Map(elements.filter(isBoxElement).map(n => [n.id, n]));
  for (const el of elements) {
    if (!el || el.type !== 'arrow') continue;
    const fromEl = nodeMap.get(el.startBinding?.elementId);
    const toEl = nodeMap.get(el.endBinding?.elementId);
    if (!fromEl || !toEl || fromEl.id === toEl.id) continue;
    const savedByOldRouter = el.startBinding.lockSide || el.endBinding.lockSide;
    if (movedIds && !movedIds.has(fromEl.id) && !movedIds.has(toEl.id) && !savedByOldRouter) continue;
    const pins = clearPins ? [] : [el.startBinding.pin, el.endBinding.pin];
    Object.assign(el, arrowEnds(fromEl, toEl), { curveType: normalizeCurveType(el.curveType, 'curved'), curveOffset: 0 });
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

/**
 * Refits all grouping zones around their members.
 * Preserves imported zones that lack `memberIds` by inferring geometric containment (matching ExcaliFlow).
 */
export function refitZones(elements = []) {
  const boxes = elements.filter(isBoxElement);
  const nodeMap = new Map(boxes.map(n => [n.id, n]));
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (!el || el.type !== 'zone') continue;

    let members = [];
    if (Array.isArray(el.memberIds)) {
      members = el.memberIds.map(id => nodeMap.get(id)).filter(Boolean);
      if (members.length === 0) {
        elements.splice(i, 1);
        continue;
      }
    } else {
      // Imported geometric zone without memberIds — infer members by box center containment
      const zx = el.x || 0;
      const zy = el.y || 0;
      const zw = el.width || 0;
      const zh = el.height || 0;
      members = boxes.filter(n => {
        const cx = n.x + (n.width || 160) / 2;
        const cy = n.y + (n.height || 70) / 2;
        return cx >= zx && cx <= zx + zw && cy >= zy && cy <= zy + zh;
      });
      if (members.length === 0) continue; // Keep empty geometric zone untouched instead of deleting user data
    }

    el.memberIds = members.map(m => m.id);
    Object.assign(el, computeZoneBounds(members));
    el.versionNonce = (el.versionNonce || 1) + 1;
  }
}
