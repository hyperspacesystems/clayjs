import { stripEphemeral, isEphemeralAttr } from "../../src/lib/ephemeral.js";
import { HyperMorph } from "../../src/vendor/hyper-morph.vendor.js";
import { mergeIgnoresAttr, mergeVetoesAttr } from "../../src/lib/root-attrs.js";

const tick = () => new Promise((r) => setTimeout(r, 10));

// ephemeral:children: the element saves, merges and moves with its record; its child
// nodes are this tab's and the file always holds it empty.

test("jsdom matches the escaped marker selector", () => {
  document.body.innerHTML = '<div id="h" ephemeral:children><b id="b">x</b></div>';
  expect(document.querySelector("[ephemeral\\:children]").id).toBe("h");
  expect(document.getElementById("b").closest("[ephemeral\\:children]").id).toBe("h");
});

test("stripEphemeral empties the element, keeps its attributes and marker, and reaches templates", () => {
  const root = document.createElement("div");
  root.innerHTML = '<div class="faces" data-x="1" ephemeral:children><span>Ada</span></div><template><p ephemeral:children>drawn</p></template>';
  stripEphemeral(root);
  const host = root.querySelector(".faces");
  expect(host.childNodes.length).toBe(0);
  expect(host.getAttribute("data-x")).toBe("1");
  expect(host.hasAttribute("ephemeral:children")).toBe(true);
  expect(root.querySelector("template").innerHTML).toBe('<p ephemeral:children=""></p>');
  expect(isEphemeralAttr("children", host)).toBe(false);
});

describe("the hub and undo ignore what is inside", () => {
  let Mutation;
  beforeAll(async () => { Mutation = (await import("../../src/lib/mutation.js")).default; });

  test("drawing inside reaches no subscriber, and the element's own attributes still do", async () => {
    document.body.innerHTML = '<div id="h" ephemeral:children><b id="b">x</b></div>';
    await tick();
    const seen = [];
    const sub = Mutation.onAnyChange({ debounce: 0, require: "observed" }, (changes) => seen.push(...(changes || [])));
    const h = document.getElementById("h");
    h.innerHTML = "<i>drawn</i>";
    h.querySelector("i").textContent = "again";
    h.querySelector("i").setAttribute("title", "t");
    h.firstChild.firstChild.data = "text";
    await tick();
    expect(seen).toHaveLength(0);
    h.setAttribute("data-x", "1");
    await tick();
    expect(seen.length).toBeGreaterThan(0);
    sub();
  });

  test("an element that gets the marker later is ignored from then on", async () => {
    document.body.innerHTML = '<div id="h"><b>x</b></div>';
    await tick();
    const h = document.getElementById("h");
    h.setAttribute("ephemeral:children", "");
    await tick();
    const seen = [];
    const sub = Mutation.onAnyChange({ debounce: 0, require: "observed" }, (changes) => seen.push(...(changes || [])));
    h.firstChild.textContent = "drawn";
    await tick();
    expect(seen).toHaveLength(0);
    sub();
  });

  test("the page's undo, fed by the hub, records nothing for drawing inside and still records an edit beside it", async () => {
    const { undo } = await import("../../src/plugins/undo.js");
    document.body.innerHTML = '<section id="s"><div id="h" ephemeral:children><span>old</span></div><p id="p">a</p></section>';
    await tick();
    window.clay = { ...(window.clay || {}), Mutation };
    const main = undo.start({ scope: document.body, bindKeys: false });
    const h = document.getElementById("h");
    h.innerHTML = "<span>Ada</span>";
    h.querySelector("span").textContent = "Bo";
    h.querySelector("span").setAttribute("title", "Bo");
    h.querySelector("span").firstChild.data = "Cy";
    await tick();
    main.flush();
    expect(main.canUndo).toBe(false);
    document.getElementById("p").textContent = "b";
    await tick();
    main.flush();
    expect(main.canUndo).toBe(true);
    undo.stop();
  });
});

test("undo removes an added record after a script draws inside its ephemeral:children element", async () => {
  const Mutation = (await import("../../src/lib/mutation.js")).default;
  const { undo } = await import("../../src/plugins/undo.js");
  const region = await import("../../src/lib/region-policy.js");
  document.body.innerHTML = '<ul id="cards"><li id="c1">one</li></ul><p id="p">a</p>';
  await tick();
  window.clay = { ...(window.clay || {}), Mutation, region };
  const main = undo.start({ scope: document.body, bindKeys: false });
  document.getElementById("p").textContent = "b";
  await tick();
  main.flush();
  document.getElementById("cards").insertAdjacentHTML("beforeend", '<li id="c2">two<span class="due" ephemeral:children></span></li>');
  await tick();
  main.flush();
  document.querySelector("#c2 .due").innerHTML = "<b>Due today</b>";
  await tick();
  main.flush();
  await main.undo();
  await tick();
  expect(document.getElementById("c2")).toBeNull();
  expect(document.getElementById("p").textContent).toBe("b");
  undo.stop();
});

test("captureSnapshot and the sync payload hold the element empty, and the page keeps its drawing", async () => {
  const { captureSnapshot, serializeForSync } = await import("../../src/core/snapshot.js");
  document.body.innerHTML = '<div id="h" data-x="1" ephemeral:children><span>Ada</span></div>';
  const html = serializeForSync(captureSnapshot({ flushUndo: false, authored: false }));
  expect(html).toContain('<div id="h" data-x="1" ephemeral:children=""></div>');
  expect(document.getElementById("h").textContent).toBe("Ada");
});

test("a peer merge moves the element's attributes and leaves this tab's drawing", async () => {
  document.body.innerHTML = '<p>a</p><div id="h" data-x="1" ephemeral:children><span>Ada</span></div>';
  const root = document.documentElement.cloneNode(true);
  const toLive = new Map();
  const pair = (c, l) => { toLive.set(c, l); for (let i = 0; i < c.childNodes.length; i++) pair(c.childNodes[i], l.childNodes[i]); };
  pair(root, document.documentElement);
  stripEphemeral(root);
  const base = "<!DOCTYPE html>" + root.outerHTML;
  await HyperMorph.mergeDocument({
    live: document,
    base,
    local: { root, toLive: (n) => toLive.get(n) || null },
    remote: base.replace("<p>a</p>", "<p>b</p>").replace('data-x="1"', 'data-x="2"'),
    keepLiveOnly: true,
    opaque: (el) => el.hasAttribute("ephemeral:children"),
    ignoreAttribute: mergeIgnoresAttr,
    hooks: { beforeAttributeUpdated: mergeVetoesAttr },
  });
  expect(document.querySelector("p").textContent).toBe("b");
  expect(document.getElementById("h").getAttribute("data-x")).toBe("2");
  expect(document.getElementById("h").textContent).toBe("Ada");
});

test("a document transform that draws inside an ephemeral:children element leaves the comparison copy empty", async () => {
  const { addDocumentTransform, captureForComparison } = await import("../../src/core/snapshot.js");
  document.body.innerHTML = '<div id="h" ephemeral:children><span>Ada</span></div>';
  const ac = new AbortController();
  addDocumentTransform((clone) => { const h = clone.querySelector("#h"); if (h) h.innerHTML = "<em>painted</em>"; }, { signal: ac.signal });
  const copy = captureForComparison({ flushUndo: false });
  ac.abort();
  expect(copy).toContain('<div id="h" ephemeral:children=""></div>');
  expect(copy).not.toContain("painted");
  expect(document.getElementById("h").textContent).toBe("Ada");
});

test("typing in a field drawn inside an ephemeral:children element leaves the page clean", async () => {
  const gate = await import("../../src/lib/dirty-gate.js");
  window.clayEditMode = true;
  gate.startDirtyGate();
  document.body.innerHTML = '<div ephemeral:children><input id="drawn"></div><input id="real">';
  await tick();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  expect(gate.pageMaybeDirty()).toBe(false);
  document.getElementById("drawn").dispatchEvent(new Event("input", { bubbles: true }));
  expect(gate.pageMaybeDirty()).toBe(false);
  document.getElementById("real").dispatchEvent(new Event("input", { bubbles: true }));
  expect(gate.pageMaybeDirty()).toBe(true);
});
