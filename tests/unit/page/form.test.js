import { history } from "../../../src/vendor/prosemirror.vendor.js";
import * as I from "../../../src/page/items.js";
import * as formFeature from "../../../src/page/features/form.js";
import { installPageFeature } from "../../../src/page/editor.js";
import { DEFAULTS, canon, parseModel, project, renderModel, revOf } from "../../../src/page/projection.js";
import { blockMap, docFromBlocks } from "../../../src/page/model.js";
import { schema } from "../../../src/page/schema.js";
import { requiredPageFormat } from "../../../src/page/format-level.js";
import { applyPreparedArticle, prepareSavedArticle } from "../../../src/page/reader-patch.js";
import { normalizeForm, presetForm } from "../../../src/page/form.js";
import { editor } from "./view-helpers.js";

/**
 * The form block: a native contact or booking form that emails the page owner.
 * Its fields ride in the node and the block record, its saved form posts to
 * /_/message with the thank-you attribute the message plugin reads, and the edit
 * view's controls rewrite the node through ordinary transactions.
 */

const articleOf = (inner, rev = "0") => {
  const parsed = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body><article data-blockeditor="1" data-rev="${rev}">\n${inner}\n</article></body></html>`,
    "text/html",
  );
  return parsed.querySelector("article");
};

const blocksOf = (spec) => {
  const out = {};
  spec.forEach(([id, t, attrs = {}], i) => { out[id] = { t, pos: String.fromCharCode(66 + i), ...attrs }; });
  return out;
};

const CONTACT = () => blocksOf([["f", "form", { fields: presetForm("contact").fields, title: "Say hello" }]]);

test("the form block is in the insert menu with contact aliases", () => {
  const row = I.MENU_ITEMS.find((item) => item.key === "form");
  expect(row).toMatchObject({ label: "Form", description: "Contact or booking form that emails you", insert: "form" });
  expect(I.rankItems(I.MENU_ITEMS, "form")[0].key).toBe("form");
  expect(I.rankItems(I.MENU_ITEMS, "booking")[0].key).toBe("form");
});

test("a form block round-trips through the saved article byte for byte", () => {
  const blocks = CONTACT();
  const model = project(blocks);
  const html = renderModel(model);
  expect(html).toContain('action="/_/message"');
  expect(html).toContain('message-form="Thanks, your message was sent."');
  expect(html).toContain('class="blockeditor-form-title">Say hello</h3>');
  expect(html).toContain('data-field-kind="textarea"');

  const parsed = parseModel(articleOf(html));
  expect(canon(parsed)).toBe(canon(model));
  expect(model[0]).toEqual({
    id: "f",
    t: "form",
    title: "Say hello",
    fields: [
      { id: "f-name", name: "name", label: "Name", kind: "text", required: true, placeholder: "" },
      { id: "f-email", name: "email", label: "Email", kind: "email", required: true, placeholder: "" },
      { id: "f-message", name: "message", label: "Message", kind: "textarea", required: true, placeholder: "" },
    ],
  });
  expect(revOf(parsed)).toBe(revOf(model));
});

test("a booking preset form round-trips with its own submit label and thanks", () => {
  const blocks = blocksOf([["b", "form", { ...presetForm("booking"), title: "", fields: presetForm("booking").fields }]]);
  const model = project(blocks);
  const html = renderModel(model);
  expect(html).toContain("Request booking");
  expect(html).toContain('type="date"');
  const parsed = parseModel(articleOf(html));
  expect(canon(parsed)).toBe(canon(model));
  expect(parsed[0].fields).toHaveLength(4);
});

test("a form block needs page format 1 and its defaults mirror the schema", () => {
  expect(DEFAULTS.form).toEqual({ parent: null, title: "", fields: [], submitLabel: "Send message", thanks: "Thanks, your message was sent." });
  expect(requiredPageFormat(project(CONTACT()))).toBe(1);
});

test("a form survives the live record round trip", () => {
  const blocks = CONTACT();
  const doc = docFromBlocks(schema, blocks);
  expect(canon(blockMap(doc))).toBe(canon(blocks));
  const again = docFromBlocks(schema, blockMap(doc));
  expect(canon(blockMap(again))).toBe(canon(blocks));
});

test("picking Form in the insert menu removes the /form query, asks the format gate and refuses stale targets", async () => {
  const view = editor([["e", "paragraph", "/form"]]);
  const asked = [];
  view.runFormatCommand = async (apply) => { asked.push(true); return { status: "applied", floor: 1, result: await apply({ floor: 1 }) }; };
  const row = I.MENU_ITEMS.find((item) => item.key === "form");
  expect(I.runItem(view, row, 0, { from: 1, to: 6 })).toBeInstanceOf(Promise);
  await new Promise((done) => setTimeout(done, 0));
  expect(asked).toHaveLength(1);
  expect(view.state.doc.child(0).type.name).toBe("form");
  expect(view.state.doc.child(0).attrs.fields).toHaveLength(3);
  expect(view.state.doc.child(1).type.name).toBe("paragraph");
  expect(view.state.doc.child(1).textContent).toBe("");

  // A peer insertion while the module/gate resolves makes the pre-captured range stale and refuses cleanly.
  const staleView = editor([["e", "paragraph", "/form"]]);
  staleView.runFormatCommand = async (apply) => {
    staleView.dispatch(staleView.state.tr.insertText("peer ", 1));
    return { status: "applied", floor: 1, result: await apply({ floor: 1 }) };
  };
  await I.runItem(staleView, row, 0, { from: 1, to: 6 });
  expect(staleView.state.doc.child(0).type.name).toBe("paragraph");
  expect(staleView.state.doc.child(0).textContent).toBe("peer /form");
});

const mountForm = (attrs = {}) => {
  const view = editor([["f", "form", null, { fields: presetForm("contact").fields, ...attrs }]]);
  installPageFeature({ view }, "form", formFeature);
  const dom = view.dom.querySelector("form.blockeditor-form");
  return { view, dom };
};

const fire = (el, type, init = {}) => el.dispatchEvent(new Event(type, { bubbles: true, ...init }));

test("the form edit view changes presets, fields, submit label and thanks through transactions", () => {
  const { view, dom } = mountForm();
  const attrs = () => view.state.doc.child(0).attrs;

  // A submit inside the editor never posts the visitor's form.
  const submit = new Event("submit", { bubbles: true, cancelable: true });
  dom.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);

  dom.querySelector('[data-preset="booking"]').click();
  expect(attrs().fields).toHaveLength(4);
  expect(attrs().fields[2]).toMatchObject({ label: "Preferred date", kind: "date", required: true });
  expect(attrs().submitLabel).toBe("Request booking");
  expect(attrs().thanks).toBe("Thanks, your booking request was sent.");

  const label = dom.querySelector('[data-form-part="label"][data-index="0"]');
  label.focus();
  label.value = "Prénom";
  fire(label, "input");
  // The active input stays in the DOM across keystrokes so IME composition is never broken,
  // and the submitted field name tracks the label slug.
  expect(label.isConnected).toBe(true);
  expect(attrs().fields[0].label).toBe("Prénom");
  expect(attrs().fields[0].name).toBe("prenom");

  const kind = dom.querySelector('[data-form-part="kind"][data-index="0"]');
  kind.value = "email";
  fire(kind, "change");
  expect(attrs().fields[0].kind).toBe("email");

  const required = dom.querySelector('[data-form-part="required"][data-index="3"]');
  required.checked = true;
  fire(required, "change");
  expect(attrs().fields[3].required).toBe(true);

  dom.querySelector('[data-action="down"][data-index="0"]').click();
  expect(attrs().fields[0].label).toBe("Email");
  expect(attrs().fields[1].label).toBe("Prénom");

  dom.querySelector('[data-action="add"]').click();
  expect(attrs().fields).toHaveLength(5);
  expect(attrs().fields[4].label).toBe("New field");
  expect(attrs().fields[4].name).toBe("new_field");

  dom.querySelector('[data-action="remove"][data-index="4"]').click();
  expect(attrs().fields).toHaveLength(4);
  expect(dom.contains(document.activeElement)).toBe(true);

  // Cmd+Z while focus is on a preset/action control inside the form triggers undo.
  const presetBtn = dom.querySelector('[data-preset="contact"]');
  presetBtn.focus();
  presetBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
  expect(attrs().fields).toHaveLength(5);
  dom.querySelector('[data-action="remove"][data-index="4"]').click();

  // Read-only editor refuses mutations through FormView.
  const prevEditable = view.editable;
  view.editable = false;
  dom.querySelector('[data-action="add"]').click();
  expect(attrs().fields).toHaveLength(4);
  view.editable = prevEditable;

  const title = dom.querySelector('[data-form-part="title"]');
  title.value = "Book a call";
  fire(title, "input");
  expect(attrs().title).toBe("Book a call");

  const submitLabel = dom.querySelector('[data-form-part="submit"]');
  submitLabel.value = "Send it";
  fire(submitLabel, "input");
  expect(attrs().submitLabel).toBe("Send it");

  const thanks = dom.querySelector('[data-form-part="thanks"]');
  thanks.value = "Got it.";
  fire(thanks, "input");
  expect(attrs().thanks).toBe("Got it.");

  // One undo takes back the last edit, as any other transaction.
  history.undoNoScroll(view.state, view.dispatch);
  expect(attrs().thanks).not.toBe("Got it.");
});

test("the loader brings the message plugin for a page holding a form block", async () => {
  const { resolveModules } = await import("../../../src/loader-logic.js");
  const params = new URLSearchParams("exclude=richclay,source");
  expect(resolveModules(params, false, { hasMessage: true }).plugins).toContain("plugins/message.js");
  expect(resolveModules(params, false, {}).plugins).not.toContain("plugins/message.js");

  window.clay = {};
  window.fetch = async () => ({ ok: false, status: 404, statusText: "Not Found", headers: { get: () => null }, text: async () => "", json: async () => ({}) });
  document.body.innerHTML = '<article data-blockeditor="1"><form data-id="f" data-type="form" action="/_/message" method="post" message-form="Thanks"></form></article>';
  const { boot } = await import("../../../src/loader.js");
  await new Promise((resolve) => boot(null, params, resolve));
  expect(window.clay.plugins).toContain("message");
  expect(typeof window.clay.message?.send).toBe("function");
});

test("a visitor's typed words survive a saved file landing in view mode", () => {
  const html = renderModel(project(CONTACT()));
  const live = articleOf(html, "1");
  document.body.replaceChildren(live);
  const input = live.querySelector('input[name="name"]');
  input.value = "Ada";

  const changed = renderModel(project(blocksOf([["f", "form", { fields: presetForm("contact").fields, title: "Say hello", thanks: "Sent!" }]])));
  const prepared = prepareSavedArticle(`<!DOCTYPE html><html><body><article data-blockeditor="1" data-rev="2">\n${changed}\n</article></body></html>`, document);
  expect(prepared.ok).toBe(true);
  applyPreparedArticle(prepared, { article: live });
  // The visitor's form is left alone while it holds their words.
  expect(live.querySelector('input[name="name"]').value).toBe("Ada");

  // With nothing typed the newer saved form replaces it cleanly.
  live.querySelector('input[name="name"]').value = "";
  const prepared2 = prepareSavedArticle(`<!DOCTYPE html><html><body><article data-blockeditor="1" data-rev="3">\n${changed}\n</article></body></html>`, document);
  applyPreparedArticle(prepared2, { article: live });
  expect(live.querySelector("form").getAttribute("message-form")).toBe("Sent!");
});

test("normalizeForm keeps an already normalized form unchanged", () => {
  const once = normalizeForm(presetForm("booking"));
  expect(normalizeForm(once)).toEqual(once);
});
