// The arithmetic of things on a stage: plain functions, no page. A box is { x, y, w, h, r }: its place
// before it is turned, and its turn in degrees around its middle, as CSS `rotate` has it. Both axes
// have one unit, so an app that saves percent of a 16:9 slide converts first, or a turn would skew.

const RAD = Math.PI / 180;

const turned = (x, y, degrees) => {
  const cos = Math.cos(degrees * RAD);
  const sin = Math.sin(degrees * RAD);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};

export const middle = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

// From the top left, clockwise as the box itself sees it.
export function corners(box) {
  const at = middle(box);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const p = turned((sx * box.w) / 2, (sy * box.h) / 2, box.r ?? 0);
    return { x: at.x + p.x, y: at.y + p.y };
  });
}

// The upright box around one or more boxes, as they look on the stage.
export function bounds(boxes) {
  const points = boxes.flatMap(corners);
  if (!points.length) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, r: 0 };
}

export const SIDES = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };

// A handle dragged by (dx, dy) on the stage. The side or corner across from it stays where it is, also
// when the box is turned. A box never turns inside out: it stops at `min`, and a side that is shorter than
// that already, such as the height of a line, gets no larger for it.
export function resize(box, handle, dx, dy, { keepRatio = false, fromMiddle = false, min = 1 } = {}) {
  const [sx, sy] = SIDES[handle];
  const r = box.r ?? 0;
  const pull = turned(dx, dy, -r);
  const times = fromMiddle ? 2 : 1;
  let w = box.w + sx * pull.x * times;
  let h = box.h + sy * pull.y * times;
  if (keepRatio && box.w > 0 && box.h > 0) {
    const wanted = sx && sy ? (w * box.w + h * box.h) / (box.w ** 2 + box.h ** 2) : sx ? w / box.w : h / box.h;
    const [short, long] = [Math.min(box.w, box.h), Math.max(box.w, box.h)];
    const k = Math.max(wanted, Math.min(1, min / (short < min ? long : short)));
    w = box.w * k;
    h = box.h * k;
  } else {
    w = sx ? Math.max(Math.min(min, box.w), w) : box.w;
    h = sy ? Math.max(Math.min(min, box.h), h) : box.h;
  }
  const at = middle(box);
  if (!fromMiddle) {
    const moved = turned((sx * (w - box.w)) / 2, (sy * (h - box.h)) / 2, r);
    at.x += moved.x;
    at.y += moved.y;
  }
  return { x: at.x - w / 2, y: at.y - h / 2, w, h, r };
}

// How far to drag a handle of a box that keeps its shape, so that one of its sides ends where `pull` (snap)
// has it: the side that is nearest to a line.
export function keepingShape(box, handle, now, pull, { fromMiddle = false } = {}) {
  const [sx, sy] = SIDES[handle];
  const times = fromMiddle ? 2 : 1;
  const sizes = { x: [pull.dx, (now.w + times * sx * pull.dx) / box.w], y: [pull.dy, (now.h + times * sy * pull.dy) / box.h] };
  const [first] = pull.guides.map(({ axis }) => sizes[axis]).sort(([a], [b]) => Math.abs(a) - Math.abs(b));
  const k = first ? first[1] : now.w / box.w;
  return { x: (sx * (k - 1) * box.w) / times, y: (sy * (k - 1) * box.h) / times };
}

// ---- lines: a box as long as the line, turned around its middle ----

// Where a line starts and where it ends.
export function endsOf(box) {
  const at = middle(box);
  const half = turned(box.w / 2, 0, box.r ?? 0);
  return [{ x: at.x - half.x, y: at.y - half.y }, { x: at.x + half.x, y: at.y + half.y }];
}

export function lineBetween(start, end, h) {
  const w = Math.hypot(end.x - start.x, end.y - start.y);
  return { x: (start.x + end.x - w) / 2, y: (start.y + end.y - h) / 2, w, h, r: angleTo(start, end) };
}

// The nearest place to `to` on a line from `from` at a whole number of steps.
export function atStep(from, to, step) {
  const angle = angleTo(from, to);
  const whole = Math.round(angle / step) * step;
  const length = Math.hypot(to.x - from.x, to.y - from.y) * Math.cos((angle - whole) * RAD);
  const by = turned(length, 0, whole);
  return { x: from.x + by.x, y: from.y + by.y };
}

export const angleTo = (from, point) => Math.atan2(point.y - from.y, point.x - from.x) / RAD;

const upright = (degrees) => ((((degrees + 180) % 360) + 360) % 360) - 180;

// Several boxes turned together go around one point, and each turns by the same angle.
export function turnBy(boxes, degrees, around = middle(bounds(boxes))) {
  return boxes.map((box) => {
    const at = middle(box);
    const p = turned(at.x - around.x, at.y - around.y, degrees);
    return { ...box, x: around.x + p.x - box.w / 2, y: around.y + p.y - box.h / 2, r: upright((box.r ?? 0) + degrees) };
  });
}

// Whether an upright box and a turned one share a spot: there is no direction in which one lies beside the other.
export function overlaps(area, box) {
  const [mine, its] = [corners({ ...area, r: 0 }), corners(box)];
  return [0, 90, box.r ?? 0, (box.r ?? 0) + 90].every((degrees) => {
    const along = turned(1, 0, degrees);
    const reach = (points) => points.map((p) => p.x * along.x + p.y * along.y);
    const [a, b] = [reach(mine), reach(its)];
    return Math.max(...a) > Math.min(...b) && Math.max(...b) > Math.min(...a);
  });
}

const PARTS = ["x", "y", "w", "h", "r"];
// What of a box is another value than it was, or null. A person who moves a thing says nothing about its
// size, so a coworker's resize at that moment stands.
export function changeOf(was, now) {
  const parts = PARTS.filter((key) => now[key] !== undefined && Math.abs(now[key] - (was[key] ?? 0)) > 0.1);
  return parts.length ? Object.fromEntries(parts.map((key) => [key, now[key]])) : null;
}

const linesOf = (box, axis) => {
  const start = axis === "x" ? box.x : box.y;
  const size = axis === "x" ? box.w : box.h;
  return [start, start + size / 2, start + size];
};

function nearest(moving, others, axis, within, side) {
  let best = null;
  const own = linesOf(moving, axis);
  for (const line of side === undefined ? own : side ? [own[side + 1]] : []) {
    for (const other of others) {
      for (const at of linesOf(other, axis)) {
        const by = at - line;
        if (Math.abs(by) <= within && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at };
      }
    }
  }
  return best;
}

// How far to nudge a moving box so its edges or middle meet those of the others, and the lines to draw.
// Every box here is upright (bounds), and the stage itself is one of the others. With a handle, only the
// sides it drags are looked at.
export function snap(moving, others, within, handle = null) {
  const [sx, sy] = handle ? SIDES[handle] : [];
  const x = nearest(moving, others, "x", within, sx);
  const y = nearest(moving, others, "y", within, sy);
  const placed = { ...moving, x: moving.x + (x?.by ?? 0), y: moving.y + (y?.by ?? 0) };
  const meets = (box, axis, at) => linesOf(box, axis).some((line) => Math.abs(line - at) < 0.01);
  const guide = (axis, at) => {
    const across = axis === "x" ? "y" : "x";
    const ends = [placed, ...others.filter((box) => meets(box, axis, at))].flatMap((box) => linesOf(box, across));
    return { axis, at, from: Math.min(...ends), to: Math.max(...ends) };
  };
  return { dx: x?.by ?? 0, dy: y?.by ?? 0, guides: [...(x ? [guide("x", x.at)] : []), ...(y ? [guide("y", y.at)] : [])] };
}

const ALIGN = { left: ["x", 0], center: ["x", 0.5], right: ["x", 1], top: ["y", 0], middle: ["y", 0.5], bottom: ["y", 1] };

// `units` is a list of lists: the boxes of one group move as one. Alone, a unit lines up with `stage`.
export function align(units, how, stage) {
  const [axis, part] = ALIGN[how];
  const size = axis === "x" ? "w" : "h";
  const frame = units.length > 1 ? bounds(units.flat()) : stage;
  return units.flatMap((unit) => {
    const own = bounds(unit);
    const by = frame[axis] + frame[size] * part - (own[axis] + own[size] * part);
    return unit.map((box) => ({ ...box, [axis]: box[axis] + by }));
  });
}

// Equal gaps between the first and the last, which stay.
export function distribute(units, axis) {
  const size = axis === "x" ? "w" : "h";
  const row = units.map((unit) => ({ unit, own: bounds(unit) })).sort((a, b) => a.own[axis] + a.own[size] / 2 - (b.own[axis] + b.own[size] / 2));
  const first = row[0].own;
  const last = row.at(-1).own;
  const inner = row.slice(1, -1);
  const free = last[axis] - (first[axis] + first[size]) - inner.reduce((sum, { own }) => sum + own[size], 0);
  const gap = free / (row.length - 1);
  let at = first[axis] + first[size] + gap;
  const moved = new Map();
  for (const { unit, own } of inner) {
    moved.set(unit, at - own[axis]);
    at += own[size] + gap;
  }
  return units.flatMap((unit) => unit.map((box) => ({ ...box, [axis]: box[axis] + (moved.get(unit) ?? 0) })));
}
