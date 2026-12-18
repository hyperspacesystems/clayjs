/** @jest-environment node */
// Jest's node environment hands out the outer realm's structuredClone, whose objects fail the
// writer's plain-object check; the writer itself runs in one realm everywhere else.
globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
import { migrateHybridValues } from "../../../../src/page/ybind/migrate.js";
import { readYValue, writeYValue } from "../../../../src/page/ybind/external.js";
import { docFromValue } from "../../../../src/page/ybind/provider.js";
import { createPageDoc } from "../../../../src/page/ybind/layout.js";
import { reduceRecovery } from "../../../../src/page/ybind/recovery.js";

const seed = (blocks) => migrateHybridValues([{ blocks }]);
const PAGE = {
  t1: { t: "heading", level: 1, pos: "1", c: "Title" },
  b: { t: "paragraph", pos: "2", c: "Para B" },
  c: { t: "paragraph", pos: "3", c: "Para C" },
  d: { t: "paragraph", pos: "4", c: "Para D" },
  e: { t: "paragraph", pos: "5", c: "Para E" },
};
const ordered = (blocks) => Object.entries(blocks).sort(([, x], [, y]) => (x.pos < y.pos ? -1 : 1));
const list = (blocks) => ordered(blocks).map(([id, { pos, ...block }]) => ({ id, ...block }));
const texts = (blocks) => ordered(blocks).map(([id, block]) => [id, block.t, block.c]);
const merge = (base, ...writes) => ({ ...base, y: Object.assign({}, base.y, ...writes.map((write) => write.updates)) });
const recoverable = (value) => {
  const doc = docFromValue(value, { strict: true });
  try {
    return reduceRecovery(createPageDoc(doc)).list.filter((record) => record.recoverable)
      .flatMap((record) => record.blocks.flatMap((block) => block.runs.filter((run) => run.displaced).map((run) => run.text)));
  } finally { doc.destroy(); }
};

test("one write adds, removes, moves and reformats blocks and keeps every kept id", async () => {
  const value = seed(PAGE);
  const { blocks, revision } = await readYValue(value);
  const [t1, b, , d, e] = list(blocks);
  const out = await writeYValue(value, { expectedRevision: revision, blocks: [
    t1, d, { ...b, c: "Para B bold", m: [[7, ""], [4, "b"]] }, { t: "paragraph", c: "New X" }, { ...e, t: "heading", level: 3 },
  ] });
  const rows = texts(out.blocks);
  expect(rows.map(([, t, c]) => [t, c])).toEqual([["heading", "Title"], ["paragraph", "Para D"], ["paragraph", "Para B bold"], ["paragraph", "New X"], ["heading", "Para E"]]);
  expect(rows.map(([id]) => id).filter((id) => id in PAGE)).toEqual(["t1", "d", "b", "e"]);
  expect(out.blocks.b.m).toEqual([[7, ""], [4, "b"]]);
  expect(out.blocks.e.level).toBe(3);
  expect(out.blocks.c).toBeUndefined();
  expect(recoverable(out.value)).toEqual([]);
});

test("an unchanged page writes nothing", async () => {
  const value = seed(PAGE);
  const { blocks, revision } = await readYValue(value);
  const out = await writeYValue(value, { expectedRevision: revision, blocks: ordered(blocks).map(([id, block]) => ({ id, ...block })) });
  expect(out.updates).toEqual({});
  expect(out.revision).toBe(revision);
});

test("typing in blocks the write leaves alone merges in, even between added and removed blocks", async () => {
  const value = seed(PAGE);
  const { blocks, revision } = await readYValue(value);
  const [t1, b, c, d] = list(blocks);
  const claude = await writeYValue(value, { expectedRevision: revision, blocks: [{ t: "paragraph", c: "Top" }, t1, b, { ...c, c: "Para C edited" }, d, { t: "paragraph", c: "Bottom" }] });
  const tab = await writeYValue(value, { expectedRevision: revision, changes: [{ id: "b", content: { c: "Para B typed" } }, { id: "c", content: { c: "!Para C" } }, { id: "d", content: { c: "Para typed D" } }] });
  const merged = await readYValue(merge(value, claude, tab));
  expect(texts(merged.blocks).map(([, , text]) => text)).toEqual(["Top", "Title", "Para B typed", "!Para C edited", "Para typed D", "Bottom"]);
  expect(recoverable(merge(value, claude, tab))).toEqual([]);
});

test("typing in a block the write moves at the same time is kept as a recoverable change", async () => {
  const value = seed(PAGE);
  const { blocks, revision } = await readYValue(value);
  const [t1, b, c, d, e] = list(blocks);
  const claude = await writeYValue(value, { expectedRevision: revision, blocks: [t1, d, b, c, e] });
  const tab = await writeYValue(value, { expectedRevision: revision, changes: [{ id: "d", content: { c: "Para D typed" } }] });
  const both = merge(value, claude, tab);
  expect(texts((await readYValue(both)).blocks).map(([id, , text]) => [id, text])).toEqual([["t1", "Title"], ["d", "Para D"], ["b", "Para B"], ["c", "Para C"], ["e", "Para E"]]);
  expect(recoverable(both)).toEqual([" typed"]);
});

test("refuses a bad page before writing anything", async () => {
  const value = seed(PAGE);
  const { blocks, revision } = await readYValue(value);
  const all = list(blocks);
  const code = async (options) => writeYValue(value, { expectedRevision: revision, ...options }).then(() => "written", (error) => error.code);
  expect(await code({ blocks: [] })).toBe("invalid-content");
  expect(await code({ blocks: all, changes: [] })).toBe("invalid-content");
  expect(await code({ blocks: [...all, { id: "nope", t: "paragraph", c: "x" }] })).toBe("invalid-content");
  expect(await code({ blocks: [...all, all[1]] })).toBe("invalid-content");
  expect(await code({ blocks: [...all, { t: "no_such_type", c: "x" }] })).toBe("invalid-content");
  expect(await code({ blocks: [...all, { t: "heading", level: "high", c: "x" }] })).toBe("invalid-content");
  expect(await code({ blocks: [...all, { t: "paragraph", c: "x", m: [[5, "b"]] }] })).toBe("invalid-content");
  expect(await writeYValue(value, { expectedRevision: "stale", blocks: all }).catch((error) => error.code)).toBe("stale-revision");
});

test("refuses to reorder blocks inside a toggle", async () => {
  const value = seed({
    t: { t: "toggle", pos: "1", c: "Group", open: true },
    x: { t: "paragraph", pos: "2", c: "one", parent: "t" },
    y: { t: "paragraph", pos: "3", c: "two", parent: "t" },
  });
  const { blocks, revision } = await readYValue(value);
  const [t, x, y] = list(blocks);
  expect(await writeYValue(value, { expectedRevision: revision, blocks: [t, y, x] }).catch((error) => error.code)).toBe("unsupported-move");
});

// A move whose new neighbour sits inside a toggle is refused rather than nesting the block.
test("a top-level block moved to just after a toggle's last child is refused, never nested", async () => {
  const value = seed({
    a: { t: "paragraph", pos: "1", c: "Top" },
    m: { t: "paragraph", pos: "2", c: "Moved" },
    t: { t: "toggle", pos: "3", c: "Group", open: true },
    k: { t: "paragraph", pos: "4", c: "Inside", parent: "t" },
  });
  const { blocks, revision } = await readYValue(value);
  const [a, m, t, k] = list(blocks);
  const out = await writeYValue(value, { expectedRevision: revision, blocks: [a, t, k, m] }).catch((error) => error);
  expect(out.code).toBe("unsupported-move");
});

test("a block added right after a bold block keeps its own marks", async () => {
  const value = seed(PAGE);
  const first = await readYValue(value);
  const bold = await writeYValue(value, { expectedRevision: first.revision, changes: [{ id: "b", content: { c: "Para B", m: [[6, "b"]] } }] });
  const { blocks, revision } = await readYValue(bold.value);
  const [t1, b, c, d, e] = list(blocks);
  const out = await writeYValue(bold.value, { expectedRevision: revision, blocks: [t1, b, { t: "paragraph", c: "Bold then plain", m: [[4, "b"], [11, ""]] }, c, d, e] });
  expect(Object.values(out.blocks).find((block) => block.c === "Bold then plain").m).toEqual([[4, "b"], [11, ""]]);
  expect(out.blocks.b.m).toEqual([[6, "b"]]);
});
