import { jest } from "@jest/globals";
import { $, $$, hostOf, rootOf } from "./helpers/editor-ui.js";
import { applyHead } from "../../src/plugins/menu/seo-head.js";
import { S } from "../../src/plugins/menu/share-image-strings.js";
import {
  DESIGNS,
  handSetPointers,
  hasPhotoSlot,
  headlineOf,
  isEdited,
  joinDraft,
  managedPointers,
  photoOf,
  readCard,
  sameDraft,
  setCardDisabled,
  setHeadline,
  setPhoto,
  splitDraft,
  starterDraft,
  writeCard,
} from "../../src/plugins/menu/share-image-edits.js";

// Scenario: the Share image section of the SEO sheet writes a card template and image
// tags into the person's file. These cases prove each rule the section implements, on
// the edit functions first and then through the open sheet, whose Done is the only
// write.

const SLOT = "/notes.html";
const HEAD = '<title>Start title</title><meta name="description" content="Start description">';
const BODY = '<div id="content">start</div>';
const MANAGED = "/_/uploads/assets-document-1/share-image-0123abcd.png";
const PHOTO = "/_/uploads/a/share-photo-0123456789abcdef.jpg";

const resetPage = (head = "", body = "") => {
  document.head.innerHTML = head;
  document.body.innerHTML = body;
};

const parsed = (draft) => {
  const holder = document.createElement("template");
  holder.innerHTML = draft;
  return holder.content.firstElementChild;
};

const draftImg = (draft) => parsed(draft).content.querySelector("img");
const draftH1 = (draft) => parsed(draft).content.querySelector("h1");
const keyOf = (meta) => meta.getAttribute("property") || meta.getAttribute("name");

const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

function clearRoot() {
  const root = document.documentElement;
  for (const name of Array.from(root.attributes, (attribute) => attribute.name)) root.removeAttribute(name);
}

function response({ ok = true, status = 200, body = "", headers = {} } = {}) {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Not Found",
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    text: async () => body,
    json: async () => JSON.parse(body || "{}"),
  };
}

async function boot({ head = HEAD, body = BODY, extensions = ["share-image", "upload"], status = null, photo = null, plugins = "menu,undo" } = {}) {
  jest.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  delete window.clayEditMode;
  delete window.__hyperclayEditMode;
  document.cookie = "isAdminOfCurrentResource=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  document.cookie = "isAdminOfCurrentResource=true; path=/";
  clearRoot();
  window.history.replaceState({}, "", `${SLOT}?editmode=true`);
  document.head.innerHTML = head;
  document.body.innerHTML = body;
  window.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = (options && options.method) || "GET";
    if (method === "HEAD") return response({});
    if (url.includes("/_/meta")) {
      return response({ body: JSON.stringify({ spec: 1, extensions, document: { upload: { maxBytes: 10000000 } } }) });
    }
    if (url.includes("/_/share-image/photo")) {
      return photo ? response(photo) : response({ ok: false, status: 404 });
    }
    if (url.includes("/_/share-image")) {
      return status ? response({ body: JSON.stringify(status) }) : response({ ok: false, status: 404 });
    }
    if (method === "POST") return response({ body: "{}" });
    return response({ ok: false, status: 404 });
  };
  window.clay = {};
  const params = new URLSearchParams(`plugins=${plugins}&exclude=richclay,source`);
  const { boot: run } = await import("../../src/loader.js");
  await new Promise((resolve) => run(null, params, resolve));
  await settle();
}

async function openSheet() {
  $(".clay-menu-goo", "menu").click();
  const item = $$('[role="menuitem"]', "menu").find((button) => button.dataset.menuId === "seo");
  expect(item).toBeDefined();
  item.click();
  await settle();
}

const modeButton = (mode) => $(`.clay-share-mode[data-mode="${mode}"]`, "seo");
const stepButton = (label) => $(`.clay-share-step[aria-label="${label}"]`, "seo");
const statusLabel = () => $(".clay-share-status", "seo");
const cardTemplate = () => document.head.querySelector("template[share-image]");
const metaOf = (attribute, name) => document.head.querySelector(`meta[${attribute}="${name}"]`);
const contentOf = (attribute, name) => metaOf(attribute, name)?.getAttribute("content");

async function done() {
  $(".clay-seo-apply", "seo").click();
  await settle();
}

const startNext = async (times) => {
  for (let i = 0; i < times; i++) {
    stepButton(S.nextDesign).click();
    await settle();
  }
};

afterEach(async () => {
  const cancel = $(".clay-seo-cancel", "seo");
  if (!cancel) return;
  cancel.click();
  await settle();
});

test("readCard is null without a card, and reads a disabled card as a draft without disabled", () => {
  resetPage("");
  expect(readCard(document)).toBeNull();

  resetPage('<template share-image="leaf-frame" disabled></template>');
  const card = readCard(document);
  expect(card.name).toBe("leaf-frame");
  expect(card.disabled).toBe(true);
  expect(card.draft).toContain('share-image="leaf-frame"');
  expect(card.draft).not.toContain("disabled");
});

test("setHeadline types literal text over the h1 binding and null puts the binding back", () => {
  const starter = starterDraft("leaf-frame");
  const typed = setHeadline(starter, "Hello");

  const h1 = draftH1(typed);
  expect(h1.hasAttribute("share-image-field")).toBe(false);
  expect(h1.textContent).toBe("Hello");
  expect(headlineOf(typed)).toBe("Hello");

  const restored = setHeadline(typed, null);
  const back = draftH1(restored);
  expect(back.getAttribute("share-image-field")).toBe("title");
  expect(back.textContent).toBe("");
  expect(headlineOf(restored)).toBeNull();
});

test("a headline bound with share-image-text reads as typed-out, and typing clears every binding", () => {
  const draft = '<template share-image="x"><h1 share-image-text="h2"></h1></template>';

  expect(headlineOf(draft)).toBeNull();

  const h1 = parsed(setHeadline(draft, "Typed")).content.querySelector("h1");
  expect(h1.hasAttribute("share-image-text")).toBe(false);
  expect(h1.hasAttribute("share-image-field")).toBe(false);
  expect(h1.textContent).toBe("Typed");
});

test("setPhoto writes the src over the image binding, and an empty src puts the binding back", () => {
  const starter = starterDraft("split-folio");
  const withPhoto = setPhoto(starter, PHOTO);

  const img = draftImg(withPhoto);
  expect(img.getAttribute("src")).toBe(PHOTO);
  expect(img.hasAttribute("share-image-field")).toBe(false);
  expect(photoOf(withPhoto)).toBe(PHOTO);

  const restored = setPhoto(withPhoto, "");
  const back = draftImg(restored);
  expect(back.getAttribute("share-image-field")).toBe("image");
  expect(back.hasAttribute("src")).toBe(false);
  expect(photoOf(restored)).toBe("");
});

test("setPhoto fills the image binding before an earlier logo, and an empty src puts the binding back there", () => {
  const draft = '<template share-image="x"><img src="/logo.png"><img share-image-field="image"></template>';

  const withPhoto = setPhoto(draft, PHOTO);
  expect(photoOf(withPhoto)).toBe(PHOTO);

  const [logo, slot] = [...parsed(setPhoto(withPhoto, "")).content.querySelectorAll("img")];
  expect(logo.getAttribute("src")).toBe("/logo.png");
  expect(logo.hasAttribute("share-image-field")).toBe(false);
  expect(slot.getAttribute("share-image-field")).toBe("image");
  expect(slot.hasAttribute("src")).toBe(false);
});

test("hasPhotoSlot is false for a design with no image and true for one with an image slot", () => {
  expect(hasPhotoSlot(starterDraft("leaf-frame"))).toBe(false);
  expect(hasPhotoSlot(starterDraft("split-folio"))).toBe(true);
});

test("isEdited is false for every starter and after a headline or a photo, and true after a CSS change", () => {
  for (const name of DESIGNS) expect(isEdited(name, starterDraft(name))).toBe(false);

  const touched = setPhoto(setHeadline(starterDraft("split-folio"), "Typed"), PHOTO);
  expect(isEdited("split-folio", touched)).toBe(false);

  const parts = splitDraft(starterDraft("split-folio"));
  const cssChanged = joinDraft(starterDraft("split-folio"), { html: parts.html, css: parts.css + "\nh1 { color: red }" });
  expect(isEdited("split-folio", cssChanged)).toBe(true);
});

test("splitDraft then joinDraft returns the starter for every design", () => {
  for (const name of DESIGNS) {
    const starter = starterDraft(name);
    expect(sameDraft(joinDraft(starter, splitDraft(starter)), starter)).toBe(true);
  }
});

test("writeCard replaces a card in place, appends when there is none, and sets or removes disabled", () => {
  resetPage('<template share-image="leaf-frame"></template><meta name="keep" content="1">');

  expect(writeCard(document, starterDraft("scoreboard"))).toBe(true);
  const card = cardTemplate();
  expect(card.getAttribute("share-image")).toBe("scoreboard");
  expect(card.hasAttribute("disabled")).toBe(false);
  expect(card.nextElementSibling.getAttribute("name")).toBe("keep");

  expect(writeCard(document, starterDraft("scoreboard"), { disabled: true })).toBe(true);
  expect(cardTemplate().hasAttribute("disabled")).toBe(true);

  expect(writeCard(document, starterDraft("scoreboard"))).toBe(true);
  expect(cardTemplate().hasAttribute("disabled")).toBe(false);

  resetPage('<meta name="only" content="1">');
  expect(writeCard(document, starterDraft("bookplate"))).toBe(true);
  expect(document.head.lastElementChild.localName).toBe("template");
  expect(document.head.lastElementChild.getAttribute("share-image")).toBe("bookplate");
  expect(document.head.children).toHaveLength(2);
});

test("setCardDisabled toggles the card it finds and reports when there is none", () => {
  resetPage('<template share-image="index-card"></template>');
  expect(setCardDisabled(document, true)).toBe(true);
  expect(cardTemplate().hasAttribute("disabled")).toBe(true);
  expect(setCardDisabled(document, false)).toBe(true);
  expect(cardTemplate().hasAttribute("disabled")).toBe(false);

  resetPage("");
  expect(setCardDisabled(document, true)).toBe(false);
});

test("managedPointers finds a managed share image and its details, and leaves hand-set tags alone", () => {
  resetPage(
    `<meta property="og:image" content="${MANAGED}">` +
      `<meta name="twitter:image" content="${MANAGED}">` +
      '<meta property="og:image:width" content="1200">' +
      '<meta property="og:image:height" content="630">' +
      '<meta property="og:image:type" content="image/png">',
  );
  expect(managedPointers(document).map(keyOf)).toEqual([
    "og:image",
    "twitter:image",
    "og:image:width",
    "og:image:height",
    "og:image:type",
  ]);
  expect(handSetPointers(document)).toHaveLength(0);

  resetPage(
    '<meta property="og:image" content="https://example.com/a.png">' +
      '<meta name="twitter:image" content="https://example.com/a.png">' +
      '<meta property="og:image:width" content="1200">',
  );
  expect(managedPointers(document)).toHaveLength(0);
  expect(handSetPointers(document).map(keyOf)).toEqual(["og:image", "twitter:image", "og:image:width"]);
});

test("applyHead writes the twitter card size the share image asks for, and none when it asks for nothing", () => {
  resetPage("");
  applyHead(document, {}, { largeImage: true });
  expect(contentOf("name", "twitter:card")).toBe("summary_large_image");
  expect(metaOf("property", "og:image")).toBeNull();

  resetPage("");
  applyHead(document, {}, { largeImage: false });
  expect(contentOf("name", "twitter:card")).toBe("summary");

  resetPage("");
  applyHead(document, {});
  expect(metaOf("name", "twitter:card")).toBeNull();
});

test("a file with no card whose design is not touched writes no template and no twitter card", async () => {
  await boot();

  await openSheet();
  await done();

  expect(cardTemplate()).toBeNull();
  expect(metaOf("name", "twitter:card")).toBeNull();
});

test("Next design then Done writes that design's card and a large twitter card in one undo step", async () => {
  await boot();

  await openSheet();
  const commit = jest.spyOn(window.clay.undo, "commit");
  await startNext(1);
  await done();

  const card = cardTemplate();
  expect(card).not.toBeNull();
  expect(card.getAttribute("share-image")).toBe("dot-ribbon");
  expect(card.hasAttribute("disabled")).toBe(false);
  expect(contentOf("name", "twitter:card")).toBe("summary_large_image");
  expect(commit).toHaveBeenCalledTimes(1);

  await window.clay.undo.undo();
  await settle();

  expect(cardTemplate()).toBeNull();
  expect(metaOf("name", "twitter:card")).toBeNull();
});

test("None then Done writes a disabled default card and removes the managed image tags", async () => {
  await boot({
    head:
      HEAD +
      `<meta property="og:image" content="${MANAGED}">` +
      `<meta name="twitter:image" content="${MANAGED}">` +
      '<meta property="og:image:width" content="1200">',
    status: { status: "ready", image: MANAGED },
  });

  await openSheet();
  modeButton("none").click();
  await settle();
  await done();

  const card = cardTemplate();
  expect(card).not.toBeNull();
  expect(card.getAttribute("share-image")).toBe("leaf-frame");
  expect(card.hasAttribute("disabled")).toBe(true);
  expect(metaOf("property", "og:image")).toBeNull();
  expect(metaOf("name", "twitter:image")).toBeNull();
  expect(metaOf("property", "og:image:width")).toBeNull();
});

test("a file's enabled card opens in Template mode, and None keeps its content but disables it", async () => {
  const starter = starterDraft("scoreboard");
  await boot({ head: HEAD + starter, status: { status: "none" } });

  await openSheet();
  expect(modeButton("share").getAttribute("aria-checked")).toBe("true");

  modeButton("none").click();
  await settle();
  await done();

  const card = cardTemplate();
  expect(card.getAttribute("share-image")).toBe("scoreboard");
  expect(card.hasAttribute("disabled")).toBe(true);
  const copy = card.cloneNode(true);
  copy.removeAttribute("disabled");
  expect(sameDraft(copy.outerHTML, starter)).toBe(true);
});

test("hand-set image tags open in Upload image mode, and Template removes them", async () => {
  await boot({
    head:
      HEAD +
      '<meta property="og:image" content="https://example.com/a.png">' +
      '<meta name="twitter:image" content="https://example.com/a.png">',
  });

  await openSheet();
  expect(modeButton("upload").getAttribute("aria-checked")).toBe("true");

  modeButton("share").click();
  await settle();
  await done();

  expect(metaOf("property", "og:image")).toBeNull();
  expect(metaOf("name", "twitter:image")).toBeNull();
});

test("a typed Preview image address becomes og:image and leaves the file's card alone", async () => {
  const starter = starterDraft("scoreboard");
  await boot({ head: HEAD + starter });

  await openSheet();
  const before = cardTemplate().outerHTML;
  modeButton("upload").click();
  await settle();
  const input = rootOf("seo").querySelector("#clay-seo-ogImage");
  input.value = "https://example.com/card.png";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await done();

  expect(contentOf("property", "og:image")).toBe("https://example.com/card.png");
  expect(cardTemplate().outerHTML).toBe(before);
});

test("a host without the share-image extension disables Template and Done writes no template", async () => {
  await boot({ extensions: ["upload"] });

  await openSheet();
  expect(modeButton("share").getAttribute("aria-disabled")).toBe("true");
  const note = $(".clay-share-unavailable", "seo");
  expect(note.hidden).toBe(false);
  expect(note.textContent).toContain(S.noExtension);

  modeButton("share").click();
  await settle();
  expect(modeButton("upload").getAttribute("aria-checked")).toBe("true");

  await done();
  expect(cardTemplate()).toBeNull();
});

test("a pending status shows the busy header and a progress bar", async () => {
  await boot({ head: HEAD + starterDraft("scoreboard"), status: { status: "pending" } });

  await openSheet();
  expect(statusLabel().textContent).toContain(S.headBusy);
  expect($('[role="progressbar"]', "seo").hidden).toBe(false);
});

test("a failed status shows the reason, with the code editor offered", async () => {
  await boot({ head: HEAD + starterDraft("scoreboard"), status: { status: "failed", reason: "empty-card" } });

  await openSheet();
  const alert = $('[role="alert"]', "seo");
  expect(alert.hidden).toBe(false);
  expect(alert.textContent).toContain(S.failReason["empty-card"]);
  const open = Array.from(alert.querySelectorAll("button")).find((button) => button.textContent.includes(S.editCode));
  expect(open).toBeDefined();
});

test("a ready status shows the large image header and no alert or progress", async () => {
  await boot({
    head: HEAD + starterDraft("scoreboard"),
    status: { status: "ready", image: MANAGED },
  });

  await openSheet();
  expect(statusLabel().textContent).toBe(S.headLarge);
  expect($('[role="alert"]', "seo").hidden).toBe(true);
  expect($('[role="progressbar"]', "seo").hidden).toBe(true);
});

test("an on-export status says the image is made at export", async () => {
  await boot({ head: HEAD + starterDraft("scoreboard"), status: { status: "on-export" } });

  await openSheet();
  const note = $$(".clay-seo-note", "seo").find((el) => !el.hidden && el.textContent === S.noteOnExport);
  expect(note).toBeDefined();
});

test("a pending status on the default design shows the busy header too", async () => {
  await boot({ status: { status: "pending" } });

  await openSheet();
  expect(statusLabel().textContent).toContain(S.headBusy);
});

test("an uploaded card photo becomes the card's image source", async () => {
  await boot({ status: { status: "none" }, photo: { body: JSON.stringify({ ok: true, url: PHOTO }) } });

  await openSheet();
  await startNext(3);
  const input = $('.clay-share-photo input[type="file"]', "seo");
  Object.defineProperty(input, "files", { value: [new File(["x"], "photo.png", { type: "image/png" })], configurable: true });
  input.dispatchEvent(new Event("change"));
  await settle();
  await done();

  const card = cardTemplate();
  expect(card.getAttribute("share-image")).toBe("split-folio");
  const img = card.content.querySelector("img");
  expect(img.getAttribute("src")).toBe(PHOTO);
  expect(img.hasAttribute("share-image-field")).toBe(false);
});

test("a card photo the host refuses shows why in the photo row", async () => {
  await boot({
    status: { status: "none" },
    photo: { ok: false, status: 413, body: JSON.stringify({ ok: false, code: "too-large" }) },
  });

  await openSheet();
  await startNext(3);
  const input = $('.clay-share-photo input[type="file"]', "seo");
  Object.defineProperty(input, "files", { value: [new File(["x"], "photo.png", { type: "image/png" })], configurable: true });
  input.dispatchEvent(new Event("change"));
  await settle();

  expect($(".clay-share-photo-meta", "seo").textContent).toBe(S.photoFailed["too-large"]);
});

test("a typed headline offers Sync with page, and Done writes the heading binding back", async () => {
  const typed = setHeadline(starterDraft("index-card"), "Typed");
  await boot({ head: HEAD + typed, status: { status: "none" } });

  await openSheet();
  const sync = $(".clay-share-sync", "seo");
  expect(sync.hidden).toBe(false);
  const button = Array.from(sync.querySelectorAll("button")).find((el) => el.textContent === S.syncWithPage);
  expect(button).toBeDefined();
  button.click();
  await settle();
  await done();

  const h1 = cardTemplate().content.querySelector("h1");
  expect(h1.getAttribute("share-image-field")).toBe("title");
});

// The head without the sheet's own editor styles, which opening and closing add and take away.
const headMarkup = () => {
  const copy = document.head.cloneNode(true);
  for (const el of [...copy.querySelectorAll('[clay="editor-ui"]')]) el.remove();
  return copy.innerHTML;
};

const undoButton = () =>
  $$("[data-clay-toast]", "toasts")
    .flatMap((toast) => [...toast.querySelectorAll("button")])
    .find((button) => button.textContent.trim() === "Undo");

const managedHead =
  `<meta property="og:image" content="${MANAGED}">` +
  `<meta name="twitter:image" content="${MANAGED}">` +
  '<meta property="og:image:width" content="1200">';

test("without clay.undo Done offers an Undo toast that puts the card and the managed tags back", async () => {
  const starter = starterDraft("scoreboard");
  await boot({
    plugins: "menu",
    head: HEAD + starter + `<meta property="og:image" content="${MANAGED}">` + `<meta name="twitter:image" content="${MANAGED}">`,
  });
  expect(window.clay.undo?.commit).toBeUndefined();

  await openSheet();
  modeButton("none").click();
  await settle();
  await done();

  const undo = undoButton();
  expect(undo).toBeDefined();

  undo.click();
  await settle();

  const card = cardTemplate();
  expect(card).not.toBeNull();
  expect(card.hasAttribute("disabled")).toBe(false);
  expect(sameDraft(card.outerHTML, starter)).toBe(true);
  expect(contentOf("property", "og:image")).toBe(MANAGED);
  expect(contentOf("name", "twitter:image")).toBe(MANAGED);
});

test("a managed share image shows the Preview image field empty, and Done then writes nothing", async () => {
  await boot({ head: HEAD + managedHead, status: { status: "ready", image: MANAGED } });

  await openSheet();
  expect(rootOf("seo").querySelector("#clay-seo-ogImage").value).toBe("");

  const before = headMarkup();
  await done();
  expect(headMarkup()).toBe(before);
});

test("an address typed in Upload image mode replaces a managed image and drops its details", async () => {
  await boot({ head: HEAD + managedHead, status: { status: "ready", image: MANAGED } });

  await openSheet();
  modeButton("upload").click();
  await settle();
  const input = rootOf("seo").querySelector("#clay-seo-ogImage");
  input.value = "https://example.com/own.png";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await done();

  expect(contentOf("property", "og:image")).toBe("https://example.com/own.png");
  const stillManaged = [...document.head.querySelectorAll("meta")].filter((meta) => (meta.getAttribute("content") || "").includes(MANAGED));
  expect(stillManaged).toHaveLength(0);
  expect(metaOf("property", "og:image:width")).toBeNull();
});

test("Template removes a hand-set image and the size tag that describes it", async () => {
  await boot({
    head: HEAD + '<meta property="og:image" content="https://example.com/a.png">' + '<meta property="og:image:width" content="800">',
  });

  await openSheet();
  modeButton("share").click();
  await settle();
  await done();

  expect(metaOf("property", "og:image")).toBeNull();
  expect(metaOf("property", "og:image:width")).toBeNull();
});

test("on a host without share-image, None removes a hand-set image and writes no template", async () => {
  await boot({ extensions: ["upload"], head: HEAD + '<meta property="og:image" content="https://example.com/a.png">' });

  await openSheet();
  modeButton("none").click();
  await settle();
  await done();

  expect(metaOf("property", "og:image")).toBeNull();
  expect(cardTemplate()).toBeNull();
});

test("typing in Template mode writes no og:image", async () => {
  await boot();

  await openSheet();
  expect(modeButton("share").getAttribute("aria-checked")).toBe("true");
  const input = rootOf("seo").querySelector("#clay-seo-ogImage");
  input.value = "https://example.com/x.png";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await startNext(1);
  await done();

  expect(cardTemplate()).not.toBeNull();
  expect(metaOf("property", "og:image")).toBeNull();
});

test("None after a design step keeps the file's own customised card, disabled", async () => {
  const mine = starterDraft("scoreboard").replace("</template>", "<p>mine</p></template>");
  await boot({ head: HEAD + mine, status: { status: "none" } });

  await openSheet();
  await startNext(1);
  modeButton("none").click();
  await settle();
  await done();

  const card = cardTemplate();
  expect(card.getAttribute("share-image")).toBe("scoreboard");
  expect(card.innerHTML).toContain("mine");
  expect(card.hasAttribute("disabled")).toBe(true);
});

test("a disabled customised card opens in None, and Template re-enables it with its content intact", async () => {
  const mine = starterDraft("scoreboard").replace("</template>", "<p>mine</p></template>");
  const disabled = parsed(mine);
  disabled.setAttribute("disabled", "");
  await boot({ head: HEAD + disabled.outerHTML, status: { status: "none" } });

  await openSheet();
  expect(modeButton("none").getAttribute("aria-checked")).toBe("true");

  modeButton("share").click();
  await settle();
  await done();

  const card = cardTemplate();
  expect(sameDraft(card.outerHTML, mine)).toBe(true);
  expect(card.hasAttribute("disabled")).toBe(false);
});

test("typing a new title on a share-image host writes no twitter card when nothing asks for an image", async () => {
  await boot({ head: "<title>Start title</title>" });

  await openSheet();
  const input = rootOf("seo").querySelector("#clay-seo-title");
  input.value = "A new title";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await done();

  expect(metaOf("name", "twitter:card")).toBeNull();
});

test("a Preview image address typed in Template mode is not a change, and raises no unsaved state", async () => {
  await boot();

  await openSheet();
  expect(modeButton("share").getAttribute("aria-checked")).toBe("true");
  const input = rootOf("seo").querySelector("#clay-seo-ogImage");
  input.value = "https://example.com/x.png";
  input.dispatchEvent(new Event("input", { bubbles: true }));

  expect(window.clay.hasUnsavedChanges()).toBe(false);
  await done();

  expect(hostOf("seo")).toBeNull();
  expect(metaOf("property", "og:image")).toBeNull();
});

test("readCard hands a card saved with the 1.32 binding names on under the current names, its CSS included", () => {
  resetPage('<template share-image="index-card"><style>.cell:has(> [share-count][hidden]) { display: none; } [ share-field="title"] { color: red; }</style><h1 share-field="title"></h1><b share-count="li"></b><p share-text=".a"></p><img share-src="#b" alt=""></template>', BODY);
  const holder = document.createElement("template");
  holder.innerHTML = readCard(document).draft;
  const content = holder.content.firstElementChild.content;
  expect(content.querySelector("h1").getAttribute("share-image-field")).toBe("title");
  expect(content.querySelector("b").getAttribute("share-image-count-items")).toBe("li");
  expect(content.querySelector("p").getAttribute("share-image-text")).toBe(".a");
  expect(content.querySelector("img").getAttribute("share-image-src")).toBe("#b");
  expect(content.querySelector("[share-field],[share-text],[share-count],[share-src]")).toBeNull();
  expect(content.querySelector("style").textContent).toBe('.cell:has(> [share-image-count-items][hidden]) { display: none; } [ share-image-field="title"] { color: red; }');
});

test("a starter saved with the 1.32 binding names still reads as that starter, not Edited", () => {
  const saved = starterDraft("specimen").replace(/share-image-(field|text|src)\b/g, "share-$1").replace(/share-image-count-items/g, "share-count");
  expect(saved).toContain("share-count");
  resetPage(saved, BODY);
  expect(isEdited("specimen", readCard(document).draft)).toBe(false);
});
