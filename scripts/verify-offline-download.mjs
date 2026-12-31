// Proves that a downloaded page works with no internet: packs a page with this checkout's dist/ as a download does, opens
// the file from disk in Chromium, WebKit and Firefox with the network off, presses a button, types, loads the file again,
// and looks for both. A unit test cannot: jsdom runs no modules from blob: addresses and has no file: storage.
//
//   node build.js --standalone && node scripts/verify-offline-download.mjs [page.html[=selector to press]] ...
//
// BROWSERS=chromium,firefox picks browsers, OUT=<folder> keeps the packed files. Another website's files are fetched.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import playwright from "playwright";
import { gather, sizeOf, write } from "../src/pack/pack.js";
import { runtimeFrom } from "../src/pack/runtime.js";
import { parse } from "../src/vendor/es-module-lexer.vendor.js";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const BASE = "https://clayjs.com/v1/";
const TYPES = { css: "text/css", js: "text/javascript", json: "application/json", woff2: "font/woff2", svg: "image/svg+xml" };
const TYPED = "Zebra 4321";

// The parts a bought app is made of: ClayJS with plugins it loads later, SapJS with a list, and text that is typed.
const OWN_PAGE = `<!doctype html>
<html autosave opens-in="edit"><head><meta charset="utf-8"><title>Plant shop</title>
<script src="${BASE}clay.js?plugins=autosave,undo,indicator,menu,persist,sortable&amp;exclude=source"></script>
<script src="${BASE}sap.js" defer></script></head>
<body><h1 contenteditable>Plants</h1><p><input type="text" persist></p>
<button type="button" onclick="this.nextElementSibling.insertAdjacentHTML('beforeend', '<li>One more plant</li>')">Add a plant</button><ul sortable></ul>
<main sap><template each="plant in plants"><p text="plant.name"></p></template></main></body></html>`;

async function release(href) {
  const url = new URL(href);
  if (!url.href.startsWith(BASE)) return null;
  const name = url.pathname.slice(new URL(BASE).pathname.length);
  for (const folder of ["dist", "entries", "."]) {
    try {
      return { blob: new Blob([await readFile(path.join(REPO, folder, name))]), type: TYPES[name.split(".").pop()] ?? "" };
    } catch {}
  }
  throw new Error("this checkout has no " + name + "; run node build.js --standalone first");
}

async function read(href) {
  const own = await release(href);
  if (own) return own;
  const response = await fetch(href, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140 Safari/537.36" } });
  return response.ok ? { blob: await response.blob(), type: response.headers.get("Content-Type") ?? "" } : null;
}

async function pack(name, html) {
  const gathered = await gather(html, { address: `https://shop.example/${name}.html`, read, parse, clayjs: runtimeFrom({ base: BASE, read }) });
  const stays = gathered.stays.filter(({ why }) => why !== "gone");
  return { html: await write(gathered), stays, bytes: sizeOf(gathered) };
}

const ready = (page) => page.evaluate(() => Promise.race([
  window.clay.ready.then((clay) => ({ mode: clay.mode, plugins: clay.plugins.length })),
  new Promise((_, reject) => setTimeout(() => reject(new Error("clay.ready did not come")), 10000)),
]));

const FIELDS = "textarea, input:not([type]), input[type=text], input[type=number], [contenteditable]:not([contenteditable=false])";

async function check(browser, file, press) {
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const errors = [];
  // WebKit reports every request that a file: page may not make as an error of the page.
  page.on("pageerror", (error) => /due to access control checks/.test(String(error)) || errors.push(String(error).slice(0, 200)));
  try {
    await page.goto(pathToFileURL(file).href);
    const started = await ready(page);
    const before = await page.evaluate(() => document.body.innerHTML.length);
    if (press) await page.locator(press).first().click({ timeout: 5000 });
    await page.waitForTimeout(500);
    const pressed = press ? (await page.evaluate(() => document.body.innerHTML.length)) !== before : null;
    let field = await page.evaluateHandle(() => (document.activeElement?.matches("input, textarea, [contenteditable]") ? document.activeElement : null));
    if (!field.asElement()) field = page.locator(FIELDS).filter({ visible: true }).first();
    const number = await field.evaluate((element) => element.type === "number");
    await field.click({ timeout: 5000 });
    await page.keyboard.type(number ? "4321" : TYPED, { delay: 15 });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    // Longer than autosave waits.
    await page.waitForTimeout(4000);
    const notes = await page.evaluate(() => [...document.querySelectorAll("[role=status], [role=alert]")].map((element) => element.textContent.trim()).filter(Boolean));
    await page.reload();
    await ready(page);
    const kept = await page.waitForFunction((text) => document.body.innerText.includes(text) || [...document.querySelectorAll("input, textarea")].some((element) => element.value.includes(text)), number ? "4321" : TYPED, { timeout: 5000 }).then(() => true, () => false);
    return { ok: kept && pressed !== false && errors.length === 0, ...started, pressed, kept, notes, errors };
  } catch (error) {
    return { ok: false, failed: String(error).split("\n")[0], errors };
  } finally {
    await context.close();
  }
}

const out = process.env.OUT ? path.resolve(process.env.OUT) : await mkdtemp(path.join(tmpdir(), "offline-download-"));
await mkdir(out, { recursive: true });
const pages = [{ name: "own-page", html: OWN_PAGE, press: "button" }];
for (const argument of process.argv.slice(2)) {
  const at = argument.indexOf("=");
  const file = at < 0 ? argument : argument.slice(0, at);
  pages.push({ name: path.basename(file).replace(/\.\w+$/, ""), html: await readFile(file, "utf8"), press: at < 0 ? null : argument.slice(at + 1) });
}
for (const page of pages) {
  const { html, stays, bytes } = await pack(page.name, page.html);
  page.file = path.join(out, page.name + ".html");
  await writeFile(page.file, html);
  console.log(`${page.name}: ${Math.round(bytes / 1024)} KB` + (stays.length ? ", stays on the web: " + stays.map(({ href, why }) => `${href.slice(0, 80)} (${why})`).join(", ") : ""));
}
let failed = 0;
for (const name of (process.env.BROWSERS ?? "chromium,webkit,firefox").split(",")) {
  const browser = await playwright[name].launch({ headless: true, args: name === "chromium" ? ["--mute-audio"] : [], ...(name === "firefox" ? { firefoxUserPrefs: { "media.volume_scale": "0.0" } } : {}) });
  for (const page of pages) {
    const { ok, ...found } = await check(browser, page.file, page.press);
    if (!ok) failed += 1;
    console.log(ok ? "ok  " : "FAIL", name.padEnd(8), page.name.padEnd(12), JSON.stringify(found));
  }
  await browser.close();
}
if (!process.env.OUT) await rm(out, { recursive: true });
process.exitCode = failed ? 1 : 0;
