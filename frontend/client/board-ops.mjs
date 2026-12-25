// What the agent (Python, see backend/tools.py) can ask of the canvas. Each entry answers one request.

import { boardIssues } from '../src/arrow-router.mjs';
import { layoutDiagramTopology } from '../src/diagram-engine.mjs';

const routeKey = g => (g?.samples ? g.samples.filter((_, i) => i % 3 === 0).map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ') : '');

/** Arrow paths as drawn, boiled down to what the agent weighs, and the problems on the board. */
export function measure(elements, geometriesOf, quick = false) {
  const paths = geometriesOf(elements, { quick });
  const routes = {};
  for (const [id, g] of paths) {
    if (g) routes[id] = { outSide: g.outSide, inSide: g.inSide, key: routeKey(g), turns: g.route?.length || 0, len: g.totalLen || 0 };
  }
  return { routes, ...boardIssues(elements, el => paths.get(el.id)) };
}

/** New places for boxes: { id: [x, y] }. With ids, only those boxes move. */
export function layout(elements, direction, ids) {
  layoutDiagramTopology(elements, { direction, ...(ids ? { targetNodeIds: ids } : {}) });
  return Object.fromEntries(elements.filter(e => e.width && e.type !== 'arrow' && e.type !== 'zone').map(e => [e.id, [e.x, e.y]]));
}

export function createBoardOps({ getBridge, guide, say }) {
  let seen = null; // the board as the agent last read it
  const board = () => {
    const bridge = getBridge();
    if (!bridge?.isReady()) throw new Error('Canvas not ready');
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
        tour: { active: guide.active, paused: guide.paused, hasVideo: guide.hasVideo() }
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
    tour_begin: ({ stops }) => guide.begin(stops),
    tour_resume: () => guide.resume(),
    tour_want_video: () => guide.wantVideo(),
    tour_save_video: () => guide.saveVideo()
  };
}
