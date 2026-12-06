import { HyperMorph } from "../../src/vendor/hyper-morph.vendor.js";
import { writeRuntimeUrl, restoreAuthoredUrls, keepsRuntimeUrl } from "../../src/lib/authored-url.js";

// After ClayJS reloads a script or stylesheet in place it holds a runtime URL (?v=) and
// remembers the authored one. A later merge must keep both while the file still says the
// authored URL, or the script runs again and the next save writes the runtime URL.

const file = (text, scriptAttrs = 'src="app.js" data-x="1"') =>
  `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><p>${text}</p><script ${scriptAttrs}></script></body></html>`;

function capture() {
  const clone = document.documentElement.cloneNode(true);
  const map = new Map();
  const walk = (c, l) => { map.set(c, l); for (let i = 0; i < c.childNodes.length; i++) walk(c.childNodes[i], l.childNodes[i]); };
  walk(clone, document.documentElement);
  restoreAuthoredUrls(clone);
  const base = document.implementation.createHTMLDocument("");
  base.replaceChild(clone, base.documentElement);
  return { base, root: base.documentElement, toLive: (n) => map.get(n) };
}
const savedScript = () => {
  const clone = document.documentElement.cloneNode(true);
  restoreAuthoredUrls(clone);
  return clone.querySelector("script").outerHTML;
};
// extra: a peer merge in live sync also passes keepLiveOnly.
const merge = (remote, extra = {}) => {
  const cap = capture();
  return HyperMorph.mergeDocument({
    live: document, remote, base: cap.base, local: { root: cap.root, toLive: cap.toLive }, fastPath: true,
    ignoreAttribute: (el, name, merged) => keepsRuntimeUrl(el, name, merged),
    ...extra,
  });
};

beforeEach(() => {
  document.documentElement.innerHTML = new DOMParser().parseFromString(file("one"), "text/html").documentElement.innerHTML;
  writeRuntimeUrl(document.querySelector("link"), "href", "/style.css?v=1");
  writeRuntimeUrl(document.querySelector("script"), "src", "/app.js?v=1");
});

test("a merge that changes another attribute of the tag keeps the runtime URL and the authored one", () => {
  const before = document.querySelector("script");
  merge(file("two", 'src="app.js" data-x="2"'));
  const script = document.querySelector("script");
  expect(script).toBe(before);
  expect(script.getAttribute("src")).toBe("/app.js?v=1");
  expect(script.getAttribute("data-x")).toBe("2");
  expect(savedScript()).toBe('<script src="app.js" data-x="2"></script>');
});

test("a merge where the file changes the URL itself takes the new URL and forgets the old one", () => {
  merge(file("three", 'src="app2.js" data-x="1"'));
  const script = document.querySelector("script");
  expect(script.getAttribute("src")).toBe("app2.js");
  expect(script.hasAttribute("clay-authored-url")).toBe(false);
  expect(savedScript()).toBe('<script src="app2.js" data-x="1"></script>');
});

test("a peer changes the URL, then the new file reloads in place: the save keeps the peer's URL", async () => {
  const pending = merge(file("four", 'src="app2.js" data-x="1"'), { keepLiveOnly: true });
  document.querySelector('script[src="app2.js"]')?.dispatchEvent(new Event("load"));
  await pending;
  const script = document.querySelector("script");
  expect(script.getAttribute("src")).toBe("app2.js");
  expect(savedScript()).toBe('<script src="app2.js" data-x="1"></script>');
  writeRuntimeUrl(script, "src", "/app2.js?v=2");
  expect(script.getAttribute("src")).toBe("/app2.js?v=2");
  expect(savedScript()).toBe('<script src="app2.js" data-x="1"></script>');
});

test("the rule is off for elements without a runtime URL", () => {
  const p = document.querySelector("p");
  expect(keepsRuntimeUrl(p, "class", p)).toBe(false);
  expect(keepsRuntimeUrl(document.querySelector("script"), "src", null)).toBe(false);
});
