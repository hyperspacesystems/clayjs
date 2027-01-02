import { jest } from "@jest/globals";
import { Blob as NodeBlob } from "node:buffer";
import { CompressionStream } from "node:stream/web";
import { inflateSync } from "node:zlib";
import { createPdf, packPicture } from "../../../src/lib/pdf-file.js";
import { TEXT } from "../../../src/slides/pdf.js";
import { PARTS, box, fillBrowser, settle, slide, startEditor } from "../../helpers/slides-app.js";

// Download as PDF (src/slides/pdf.js, painter.js) and the file it writes (src/lib/pdf-file.js). jsdom draws nothing and
// has no layout, so here a picture is one color and every word stands at the same place. What the slides look like in
// the file is a page test.

// What jsdom leaves out. Its own Blob can't be read as a stream, and its FileReader takes no other.
const PageBlob = globalThis.Blob;
const before = { Blob: PageBlob, Response: globalThis.Response, CompressionStream: globalThis.CompressionStream };
class Response {
  constructor(body) {
    this.body = body.stream?.() ?? body;
  }
  async arrayBuffer() {
    const pieces = [];
    for await (const piece of this.body) pieces.push(Buffer.from(piece));
    return Uint8Array.from(Buffer.concat(pieces)).buffer;
  }
}
beforeAll(() => Object.assign(globalThis, { Blob: NodeBlob, Response, CompressionStream }));
afterAll(() => Object.assign(globalThis, before));

// The file as a reader takes it: the table at its end says where each part begins.
async function read(blob) {
  const bytes = Buffer.from(await new Response(blob).arrayBuffer());
  const text = bytes.toString("latin1");
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  expect(text.slice(table, table + 5)).toBe("xref\n");
  const parts = {};
  const places = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map(([, at]) => Number(at));
  for (const [at, place] of places.entries()) {
    const head = new RegExp("^" + (at + 1) + " 0 obj\\n<< (.*?) >>\\n(stream\\n)?").exec(text.slice(place, place + 2000));
    const from = place + head[0].length;
    const length = Number(/\/Length (\d+)$/.exec(head[1])?.[1] ?? 0);
    expect(text.slice(from + length, from + length + 18)).toMatch(head[2] ? /^\nendstream\nendobj\n/ : /^endobj\n/);
    parts[at + 1] = { says: head[1], stream: bytes.subarray(from, from + length) };
  }
  const from = (says, name) => parts[new RegExp("/" + name + " (\\d+) 0 R").exec(says)[1]];
  const words = (code) => Buffer.from(code, "hex").swap16().toString("utf16le");
  const root = from(text.slice(table), "Root").says;
  const pages = /\/Kids \[(.*?)\]/.exec(from(root, "Pages").says)[1].split(/ 0 R ?/).filter(Boolean).map((id) => {
    const { says } = parts[id];
    const lines = [...from(says, "Contents").stream.toString("latin1").matchAll(/\/F (\S+) Tf (\S+) Tz 1 0 0 1 (\S+) (\S+) Tm <(\w+)> Tj/g)];
    return {
      size: /\/MediaBox \[(.*?)\]/.exec(says)[1],
      picture: from(says, "P"),
      words: lines.map(([, size, wide, x, y, code]) => ({ text: words(code), x: Number(x), y: Number(y), h: Number(size), w: Math.round((words(code).length * 0.5 * size * wide) / 100) })),
      links: [...(/\/Annots \[(.*?)\]/.exec(says)?.[1] ?? "").matchAll(/(\d+) 0 R/g)].map(([, link]) => [/\/Rect \[(.*?)\]/.exec(parts[link].says)[1], /\/URI \((.*)\) >>$/.exec(parts[link].says)[1]]),
    };
  });
  return { title: words(/\/Title <feff(\w*)>/.exec(from(text.slice(table), "Info").says)[1]), pages };
}

const everywhere = (selector, root = document) => [...root.querySelectorAll("*")].flatMap((el) => [...(el.matches(selector) ? [el] : []), ...(el.shadowRoot ? everywhere(selector, el.shadowRoot) : [])]);

describe("the file", () => {
  // Bug it catches: a place in the file is off by some bytes, and a reader says that the file is damaged.
  test("says where each of its parts is, and holds the words and links at their places", async () => {
    const pdf = await createPdf({ title: "Übung (1)" });
    const picture = { width: 2, height: 1, bytes: new Uint8Array([255, 216, 10, 62, 62]), filter: "DCTDecode" };
    pdf.page({ width: 960, height: 540, picture, words: [{ text: "Größe ", x: 10, y: 20, w: 90, h: 30 }, { text: "日本🎉", x: 10, y: 60, w: 80, h: 20 }, { text: "", x: 0, y: 0, w: 5, h: 5 }, { text: "flat", x: 0, y: 0, w: 5, h: 0 }], links: [{ url: "https://example.com/a_(b)?q=ö", x: 10, y: 20, w: 90, h: 30 }] });
    pdf.page({ width: 960, height: 540, picture });
    const { title, pages } = await read(pdf.blob());
    expect(title).toBe("Übung (1)");
    expect(pages.map(({ size }) => size)).toEqual(["0 0 960 540", "0 0 960 540"]);
    // A PDF counts from the bottom.
    expect(pages[0].words).toEqual([{ text: "Größe ", x: 10, y: 490, h: 30, w: 90 }, { text: "日本🎉", x: 10, y: 460, h: 20, w: 80 }]);
    expect(pages[0].links).toEqual([["10 490 100 520", "https://example.com/a_\\(b\\)?q=%C3%B6"]]);
    expect([...pages[0].picture.stream]).toEqual([255, 216, 10, 62, 62]);
    expect(pages[1]).toMatchObject({ words: [], links: [] });
  });

  // Bug it catches: text and drawings get the stains of a JPEG, or a photo makes the file many times larger.
  test("keeps every point of a picture, or a JPEG where that is smaller", async () => {
    const canvas = (jpeg) => ({ width: 2, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]) }) }), toBlob: (then) => then(jpeg && new Blob([jpeg])) });
    const exact = await packPicture(canvas("a JPEG that is larger than that"));
    expect([exact.filter, [...inflateSync(exact.bytes)]]).toEqual(["FlateDecode", [1, 2, 3, 4, 5, 6]]);
    expect(await packPicture(canvas("jpg"))).toMatchObject({ filter: "DCTDecode", width: 2, height: 1 });
    expect((await packPicture(canvas(null))).filter).toBe("FlateDecode");
  });
});

describe("Download as PDF", () => {
  let app = null;
  let files = [];
  let drawn = [];
  const was = {};
  const notice = () => everywhere("[data-slides-notice]")[0];
  const line = () => (notice()?.hidden === false ? notice().textContent : "");

  beforeEach(() => {
    fillBrowser();
    [files, drawn] = [[], []];
    Object.assign(was, { fetch: globalThis.fetch, context: HTMLCanvasElement.prototype.getContext, blob: HTMLCanvasElement.prototype.toBlob, decode: HTMLImageElement.prototype.decode, click: HTMLAnchorElement.prototype.click });
    HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage: (image) => drawn.push(decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1))), getImageData: () => ({ data: new Uint8ClampedArray(4) }) });
    HTMLCanvasElement.prototype.toBlob = (then) => then(null);
    HTMLImageElement.prototype.decode = async () => {};
    Range.prototype.getClientRects = function () {
      const left = parseFloat(this.startContainer.parentElement.closest(".obj").style.left) * 12.8;
      return [{ left, top: 0, width: 40, height: 20, right: left + 40, bottom: 20 }];
    };
    HTMLAnchorElement.prototype.click = function () { files.at(-1).name = this.download; };
    URL.createObjectURL = (blob) => files.push({ blob }) && "blob:" + files.length;
    URL.revokeObjectURL = () => {};
  });
  afterEach(async () => {
    app?.dispose();
    app = null;
    HTMLCanvasElement.prototype.getContext = was.context;
    HTMLCanvasElement.prototype.toBlob = was.blob;
    HTMLImageElement.prototype.decode = was.decode;
    HTMLAnchorElement.prototype.click = was.click;
    globalThis.fetch = was.fetch;
    delete Range.prototype.getClientRects;
    document.head.querySelectorAll("style.test").forEach((el) => el.remove());
  });
  const start = (slides, attributes) => ({ app } = startEditor(slides, attributes));
  const until = async (is) => {
    for (let turn = 0; turn < 400 && !is(); turn++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(is()).toBeTruthy();
  };
  const ended = () => until(() => !document.querySelector('[slides-picture="pdf"]') && !line().includes("Making"));

  // Bug it catches: somebody mails the PDF, and the comments and speaker notes of the team are in it, to be found by a search.
  test("has a page for each slide that is shown, with its words, and nothing of what readers don't see", async () => {
    const more = '<div hidden data-nosnippet data-id="n" data-pos="~" data-kind="notes"><p data-id="np" data-pos="a">SECRET</p></div>';
    start(slide("s1", "a", box("one", "a", "left:1%", "First words") + box("beside", "b", "left:120%", "Beside") + more) + slide("s2", "b", box("two", "a", "left:1%", "Skipped"), ' data-skip="yes"') + slide("s3", "c", box("three", "a", "left:1%", "Third", ' data-step="1"')));
    app.commands.run("pdf");
    await until(() => files.length);
    await ended();
    const { pages } = await read(files[0].blob);
    expect(pages.map(({ words }) => words.map(({ text }) => text))).toEqual([["First ", "words"], ["Third"]]);
    expect(drawn.join().includes("SECRET")).toBe(false);
    expect(files[0].name).toMatch(/^[^/]+\.pdf$/);
    expect([line(), document.querySelectorAll('[slides-picture="pdf"]').length]).toEqual(["", 0]);
  });

  test("Cancel ends it, and no file comes", async () => {
    start(slide("s1", "a", box("one", "a", "left:1%")) + slide("s2", "b", box("two", "a", "left:1%")));
    app.commands.run("pdf");
    await until(() => line().includes(TEXT.at(1, 2)));
    [...notice().querySelectorAll("button")].find((el) => el.textContent === "Cancel").click();
    await ended();
    expect([files, line()]).toEqual([[], ""]);
  });

  // Bug it catches: a browser that can't draw HTML shows nothing at all after the press, for good.
  test("a browser that can't make one says so, and the next press tries again", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    HTMLImageElement.prototype.decode = async () => { throw new Error("no"); };
    start(slide("s1", "a", box("one", "a", "left:1%")));
    app.commands.run("pdf");
    await until(() => line().includes(TEXT.failed));
    expect([files, error.mock.calls.length]).toEqual([[], 1]);
    error.mockRestore();
    HTMLImageElement.prototype.decode = async () => {};
    app.commands.run("pdf");
    await until(() => files.length);
  });

  // Bug it catches: a picture that could not be read is a hole in the PDF, and nobody says so before it is mailed.
  test("pictures and styles go into the drawing, and a line says which pictures could not", async () => {
    const style = Object.assign(document.createElement("style"), { className: "test", textContent: ":root { --own: red } @media print { .slide { color: blue } } .slide { background: url(/back.png) }" });
    document.head.append(style);
    const asked = [];
    globalThis.fetch = async (address) => {
      asked.push(String(address));
      if (String(address).includes("closed.example")) throw new TypeError("no");
      return { ok: true, blob: async () => new PageBlob([new Uint8Array([1, 2, 3])], { type: "image/png" }) };
    };
    const picture = (id, src) => '<img class="obj" data-id="' + id + '" data-pos="' + id + '" data-kind="image" src="' + src + '" alt="" style="left:1%;top:1%;width:9%;height:9%">';
    const remark = '<figure class="obj" data-id="r" data-pos="r" data-kind="html" style="left:1%;top:1%"><!-- Costs -- draft --><b>Costs</b></figure>';
    start(slide("s1", "a", remark + picture("a", "/one.png") + picture("b", "https://closed.example/two.png") + picture("c", "data:image/png;base64,AAAA")) + slide("s2", "b", picture("d", "/one.png")), ' @click="go()"');
    asked.length = 0;
    app.commands.run("pdf");
    await until(() => files.length);
    await ended();
    expect(line()).toContain(TEXT.lost(1));
    // One address is asked for once.
    expect(asked.filter((address) => address.endsWith("/one.png"))).toHaveLength(1);
    expect(drawn[0]).toContain('src="data:image/png;base64,AQID"');
    expect(drawn[0]).not.toMatch(/\/one\.png|closed\.example|\/back\.png/);
    expect(drawn[0]).toMatch(/:is\(html, :root\)\s*{\s*--own/);
    // A browser draws it only when it is XML.
    expect(new DOMParser().parseFromString(drawn[0], "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});
