// The arithmetic under selecting, moving, resizing, turning and aligning (src/appkit/objects/geometry.js).
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { SIDES, align, angleTo, bounds, corners, distribute, middle, resize, snap, turnBy } from "../../../src/appkit/objects/geometry.js";

const window_ = seedWindowHelpers.seedWindow({ name: "object geometry", full: 4000, routine: 300 });

function randomOf(seed) {
  let state = seed >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) random();
  const between = (from, to) => from + random() * (to - from);
  return { between, pick: (list) => list[Math.floor(random() * list.length)], box: () => ({ x: between(-200, 1200), y: between(-200, 700), w: between(20, 500), h: between(20, 400), r: between(-180, 180) }) };
}

const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// The point of a box at a side or corner, by its handle's name.
function spot(box, [sx, sy]) {
  const [nw, ne, se, sw] = corners(box);
  const part = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return part(part(nw, ne, (sx + 1) / 2), part(sw, se, (sx + 1) / 2), (sy + 1) / 2);
}
const box = (x, y, w, h, r = 0) => ({ x, y, w, h, r });

test("a quarter turn swaps how wide and how high a box looks, around the same middle", () => {
  const around = bounds([box(100, 100, 200, 100, 90)]);
  expect(around.x).toBeCloseTo(150);
  expect(around.y).toBeCloseTo(50);
  expect(around.w).toBeCloseTo(100);
  expect(around.h).toBeCloseTo(200);
});

test("the side across from a dragged handle stays where it is, however the box is turned", () => {
  for (const seed of window_.seeds) {
    const { between, pick, box: any } = randomOf(seed);
    const before = any();
    const handle = pick(Object.keys(SIDES));
    const keepRatio = pick([true, false]);
    const after = resize(before, handle, between(-600, 600), between(-600, 600), { keepRatio, min: 8 });
    const across = SIDES[handle].map((side) => -side);
    const said = `seed ${seed}, ${handle}, ${JSON.stringify({ before, after, keepRatio })}`;
    if (far(spot(before, across), spot(after, across)) > 0.001) throw new Error(`the far side moved: ${said}`);
    if (after.w < 7.999 || after.h < 7.999) throw new Error(`smaller than allowed: ${said}`);
    if (keepRatio && Math.abs(after.w / after.h - before.w / before.h) > 0.001) throw new Error(`another shape: ${said}`);
  }
});

test("a corner follows the pointer on a turned box", () => {
  const before = box(100, 100, 200, 100, 30);
  const from = spot(before, SIDES.se);
  const to = spot(resize(before, "se", 40, 25), SIDES.se);
  expect(to.x - from.x).toBeCloseTo(40);
  expect(to.y - from.y).toBeCloseTo(25);
});

test("a side handle changes one size only, and resizing from the middle keeps the middle", () => {
  expect(resize(box(10, 10, 100, 50), "e", 30, 99)).toEqual(box(10, 10, 130, 50));
  const after = resize(box(10, 10, 100, 50, 45), "e", 20, 20, { fromMiddle: true });
  expect(far(middle(after), middle(box(10, 10, 100, 50)))).toBeCloseTo(0);
  expect(after.w).toBeCloseTo(100 + 2 * Math.hypot(20, 20));
});

test("boxes turned together keep their distances, and a turn there and back changes nothing", () => {
  for (const seed of window_.seeds) {
    const { between, box: any } = randomOf(seed);
    const before = [any(), any(), any()];
    const around = middle(bounds(before));
    const by = between(-300, 300);
    const there = turnBy(before, by, around);
    if (Math.abs(far(middle(there[0]), middle(there[1])) - far(middle(before[0]), middle(before[1]))) > 0.001) throw new Error(`seed ${seed}: the boxes moved apart`);
    if (there.some(({ r }) => r < -180 || r >= 180)) throw new Error(`seed ${seed}: a turn outside -180 to 180`);
    turnBy(there, -by, around).forEach((b, i) => {
      corners(b).forEach((p, k) => {
        if (far(p, corners(before[i])[k]) > 0.001) throw new Error(`seed ${seed}: box ${i} did not come back`);
      });
    });
  }
});

test("two boxes turned a quarter go around the middle between them", () => {
  const [a, b] = turnBy([box(0, 0, 20, 10), box(80, 0, 20, 10)], 90);
  expect([middle(a), middle(b)].map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([[50, -35], [50, 45]]);
  expect([a.r, b.r]).toEqual([90, 90]);
});

test("a turned box's pointer angle is read from its middle", () => {
  expect(angleTo({ x: 10, y: 10 }, { x: 10, y: 30 })).toBeCloseTo(90);
});

test("a moving box snaps to the nearest line, and the guide reaches both boxes", () => {
  const stage = box(0, 0, 1280, 720);
  const other = box(300, 500, 100, 100);
  const got = snap(box(303, 100, 50, 50), [stage, other], 6);
  expect(got).toEqual({ dx: -3, dy: 0, guides: [{ axis: "x", at: 300, from: 100, to: 600 }] });
});

test("of two lines within reach the nearer one wins, whichever comes first", () => {
  const near = box(302, 300, 40, 10);
  const further = box(305, 400, 40, 10);
  expect(snap(box(300, 0, 500, 10), [further, near], 6).dx).toBe(2);
  expect(snap(box(300, 0, 500, 10), [near, further], 6).dx).toBe(2);
});

test("the middle of the stage pulls the middle of a box, and nothing pulls from further away", () => {
  const stage = box(0, 0, 1280, 720);
  expect(snap(box(588, 333, 100, 50), [stage], 6)).toMatchObject({ dx: 2, dy: 2 });
  expect(snap(box(500, 200, 100, 50), [stage], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
});

test("a dragged side snaps, and the sides that stay do not pull", () => {
  const other = box(300, 500, 100, 100);
  expect(snap(box(102, 100, 196, 50), [other], 6, "e")).toMatchObject({ dx: 2, dy: 0 });
  expect(snap(box(302, 100, 60, 50), [other], 6, "e")).toEqual({ dx: 0, dy: 0, guides: [] });
  expect(snap(box(302, 445, 60, 50), [other], 6, "n")).toMatchObject({ dx: 0, dy: 0 });
  expect(snap(box(302, 445, 60, 50), [other], 6, "sw")).toMatchObject({ dx: -2, dy: 5 });
});

test("one thing lines up with the stage, several with each other, and a group moves as one", () => {
  const stage = box(0, 0, 1280, 720);
  expect(align([[box(50, 50, 100, 100)]], "right", stage)).toEqual([box(1180, 50, 100, 100)]);
  const [a, b, c] = align([[box(10, 0, 100, 10)], [box(200, 50, 20, 10), box(240, 50, 60, 10)]], "left", stage);
  expect([a.x, b.x, c.x]).toEqual([10, 10, 50]);
  const [, d, e] = align([[box(10, 0, 100, 10)], [box(240, 50, 60, 10), box(200, 50, 20, 10)]], "left", stage);
  expect([d.x, e.x]).toEqual([50, 10]);
});

test("a turned box lines up by how it looks", () => {
  const [a, b] = align([[box(0, 0, 10, 10)], [box(100, 100, 200, 100, 90)]], "left", null);
  expect(a.x).toBeCloseTo(0);
  expect(bounds([b]).x).toBeCloseTo(0);
});

test("sharing out leaves the first and the last, and makes equal gaps whatever the order they were picked in", () => {
  const got = distribute([[box(400, 0, 100, 10)], [box(0, 0, 50, 10)], [box(60, 0, 150, 10)]], "x");
  expect(got.map(({ x }) => x)).toEqual([400, 0, 150]);
  expect(distribute([[box(0, 0, 10, 10)], [box(90, 0, 10, 10)]], "x").map(({ x }) => x)).toEqual([0, 90]);
});
