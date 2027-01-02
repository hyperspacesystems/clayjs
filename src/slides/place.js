// Where a thing is. The file says it in percent of the slide. The editor works in the pixels of a slide that
// is 1280 wide, and says where a thing would be if it were not turned: a turn goes around its middle.
export const SLIDE = { w: 1280, h: 720 };
const RAD = Math.PI / 180;

export const isLine = ({ props }) => props["@data-kind"] === "line";
const round = (value) => Math.round(value * 1000) / 1000 + 0;
const pixels = (percent, of) => (percent / 100) * of;
const LEAST = "css:min-height";
export const leastHeight = ({ props }) => pixels(parseFloat(/^[\d.]+(?=%$)/.exec(props[LEAST] ?? "")?.[0] ?? 0), SLIDE.h);
// A box of words says how high it is at least, so no word is ever cut off.
const heightOf = (node) => (node.props.h === undefined && (node.paras || node.grid) ? LEAST : "h");

// How far the left end of a line is from its middle: a line is saved by its left end, and turns around it.
const toEnd = ({ w, r = 0 }) => ({ x: (-w / 2) * Math.cos(r * RAD), y: (-w / 2) * Math.sin(r * RAD) });

// el is asked for what the file does not say, and for how high the words made a box.
export function boxOf(node, el) {
  const { x, y, w, h, r = 0 } = node.props;
  const high = el.offsetHeight;
  const box = {
    x: x === undefined ? el.offsetLeft : pixels(x, SLIDE.w),
    y: y === undefined ? el.offsetTop : pixels(y, SLIDE.h),
    w: w === undefined ? el.offsetWidth : pixels(w, SLIDE.w),
    h: h !== undefined ? pixels(h, SLIDE.h) : Math.abs(high - leastHeight(node)) < 1 ? leastHeight(node) : high,
    r,
  };
  if (!isLine(node)) return box;
  const end = toEnd(box);
  return { ...box, x: box.x - box.w / 2 - end.x, y: box.y - end.y };
}

// The values to save for a change of place. now is its box, and change has only the values that are
// different, so a coworker's resize during a move stands.
export function placing(node, now, change) {
  let next = { ...now, ...change };
  let keys = Object.keys(change);
  if (isLine(node)) {
    const end = toEnd(next);
    next = { ...next, x: next.x + next.w / 2 + end.x, y: next.y + end.y };
    keys = ["x", "y", "w", "r"];
  }
  const props = {};
  for (const key of keys) {
    const turn = key === "r";
    const value = turn ? round(((((next.r + 180) % 360) + 360) % 360) - 180) : round((next[key] / (key === "x" || key === "w" ? SLIDE.w : SLIDE.h)) * 100);
    if (key === "h" && heightOf(node) === LEAST) {
      if (value !== round((leastHeight(node) / SLIDE.h) * 100)) props[LEAST] = value + "%";
    } else if (round(node.props[key] ?? (turn ? 0 : NaN)) !== value) props[key] = turn && !value ? null : value;
  }
  return props;
}
