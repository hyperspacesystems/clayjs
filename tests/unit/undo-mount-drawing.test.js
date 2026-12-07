/**
 * @jest-environment jsdom
 */

/**
 * What a mount: handler draws inside its element is never an edit: redrawing a chart
 * (new text, a replaced drawing, nodes torn down inside it) leaves undo empty.
 */

const FIXTURE = `
  <main sap>
    <div id="m" mount:chart sap-mounted><svg id="s1"><g id="g1"><text id="t1">10</text></g></svg></div>
    <p id="text">authored</p>
  </main>
`;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let plugin;
let undo;
const leases = [];

beforeAll(async () => {
  plugin = await import("../../src/plugins/undo.js");
  undo = plugin.undo;
});

beforeEach(async () => {
  undo.setRecording("automatic");
  window.clay = {};
  document.body.innerHTML = FIXTURE;
  const lease = await plugin.undoParticipant().prepare({ generation: 1, isCurrent: () => true });
  lease.enable();
  leases.push(lease);
});

afterEach(() => {
  while (leases.length) leases.pop().dispose();
  undo.clear();
  window.clay = undefined;
});

const flushed = async () => {
  await settle();
  undo.flush();
};

test("new text inside a handler's drawing is not an undo step", async () => {
  document.getElementById("t1").firstChild.data = "20";
  await flushed();
  expect(undo.history).toHaveLength(0);
});

test("a handler replacing its drawing is not an undo step", async () => {
  const s2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  document.getElementById("m").replaceChildren(s2);
  await flushed();
  expect(undo.history).toHaveLength(0);
});

test("a handler tearing down nodes inside its old drawing before replacing it is not an undo step", async () => {
  const old = document.getElementById("s1");
  old.removeChild(document.getElementById("g1"));
  document.getElementById("m").replaceChildren(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
  await flushed();
  expect(undo.history).toHaveLength(0);
});

test("an edit beside the drawing is still an undo step", async () => {
  document.getElementById("text").firstChild.data = "typed";
  await flushed();
  expect(undo.history).toHaveLength(1);
});
