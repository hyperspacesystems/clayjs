// A PDF of pictures: one on each page, and over it the words that are in it, which nobody sees, so that they can be
// selected, searched and read aloud. All measures are in points, 72 to an inch, from the top left corner of the page.
//   const pdf = await createPdf({ title })
//   pdf.page({ width, height, picture, words: [{ text, x, y, w, h }], links: [{ url, x, y, w, h }] })
//   pdf.blob()
// picture is { width, height, bytes, filter } from packPicture.

const LATIN = new TextEncoder();
const number = (value) => String(Math.round(value * 100) / 100);
const hex = (text) => Array.from({ length: text.length }, (_, at) => text.charCodeAt(at).toString(16).padStart(4, "0")).join("");
const words = (text) => "<feff" + hex(text) + ">";
const ascii = (text) => "(" + text.replace(/[^\x20-\x7e]/gu, encodeURIComponent).replace(/[\\()]/g, "\\$&") + ")";
const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());

// Letters that take room and show nothing, for the words: a TrueType font with one empty letter, as wide as half of its
// height. A reader that finds no font in the file puts one of its own there, or says that one is missing. It reaches
// one unit below the line, because Apple's reader finds no words at all with a font that has no depth.
const WIDE = 500;
function blankFont() {
  const u16 = (...list) => list.flatMap((one) => [(one >> 8) & 255, one & 255]);
  const u32 = (...list) => list.flatMap((one) => [(one >>> 24) & 255, (one >>> 16) & 255, (one >>> 8) & 255, one & 255]);
  const tables = {
    glyf: [0, 0, 0, 0],
    head: [...u32(0x10000, 0x10000, 0, 0x5f0f3cf5), ...u16(0, 1000), ...u32(0, 0, 0, 0), ...u16(0, 0, WIDE, 1000, 0, 8, 2, 0, 0)],
    hhea: [...u32(0x10000), ...u16(1000, 65535, 0, WIDE, 0, 0, WIDE, 1, 0, 0, 0, 0, 0, 0, 0, 1)],
    hmtx: u16(WIDE, 0, 0),
    loca: u16(0, 0, 0),
    maxp: [...u32(0x10000), ...u16(2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
  };
  const names = Object.keys(tables);
  const head = [...u32(0x10000), ...u16(names.length, 64, 2, names.length * 16 - 64)];
  const body = [];
  for (const name of names) {
    const table = tables[name];
    const { length } = table;
    while (table.length % 4) table.push(0);
    let sum = 0;
    for (let at = 0; at < table.length; at += 4) sum = (sum + ((table[at] << 24) | (table[at + 1] << 16) | (table[at + 2] << 8) | table[at + 3])) >>> 0;
    head.push(...[...name].map((letter) => letter.charCodeAt(0)), ...u32(sum, 12 + names.length * 16 + body.length, length));
    body.push(...table);
  }
  return new Uint8Array([...head, ...body]);
}
// Every code is a letter of UTF-16, and stands for itself.
const AS_ITSELF = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;

// The picture of a canvas as a PDF can hold it: every point as it is, or as a JPEG where that is smaller, as for a photo.
export async function packPicture(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  const colors = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; from < data.length; from += 4) {
    colors[to++] = data[from];
    colors[to++] = data[from + 1];
    colors[to++] = data[from + 2];
  }
  const [exact, photo] = await Promise.all([deflate(colors), new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92))]);
  return photo && photo.size < exact.length ? { width, height, bytes: new Uint8Array(await photo.arrayBuffer()), filter: "DCTDecode" } : { width, height, bytes: exact, filter: "FlateDecode" };
}

const [CATALOG, PAGES, INFO, FONT, LETTERS, MEANING, LOOK, GLYPHS, FILE] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
export async function createPdf({ title = "", made = new Date() } = {}) {
  const parts = [];
  const places = [];
  const pages = [];
  let size = 0;
  let last = FILE;
  const put = (piece) => {
    const bytes = typeof piece === "string" ? LATIN.encode(piece) : piece;
    parts.push(bytes);
    size += bytes.length;
  };
  function object(id, entries, stream = null) {
    places[id] = size;
    const bytes = typeof stream === "string" ? LATIN.encode(stream) : stream;
    put(id + " 0 obj\n<< " + entries + (bytes ? " /Length " + bytes.length + " >>\nstream\n" : " >>"));
    if (bytes) {
      put(bytes);
      put("\nendstream");
    }
    put("\nendobj\n");
    return id;
  }

  put("%PDF-1.7\n");
  put(new Uint8Array([37, 226, 227, 207, 211, 10])); // for programs that ask whether a file is text
  object(CATALOG, "/Type /Catalog /Pages " + PAGES + " 0 R /ViewerPreferences << /DisplayDocTitle true >>");
  object(INFO, "/Title " + words(title) + " /CreationDate (D:" + made.toISOString().replace(/\..*$/, "").replace(/[-:T]/g, "") + "Z)");
  object(FONT, "/Type /Font /Subtype /Type0 /BaseFont /Blank /Encoding /Identity-H /DescendantFonts [" + LETTERS + " 0 R] /ToUnicode " + MEANING + " 0 R");
  object(LETTERS, "/Type /Font /Subtype /CIDFontType2 /BaseFont /Blank /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor " + LOOK + " 0 R /DW " + WIDE + " /CIDToGIDMap " + GLYPHS + " 0 R");
  object(MEANING, "", AS_ITSELF);
  object(LOOK, "/Type /FontDescriptor /FontName /Blank /Flags 4 /FontBBox [0 0 " + WIDE + " 1000] /ItalicAngle 0 /Ascent 1000 /Descent -1 /CapHeight 1000 /StemV 80 /FontFile2 " + FILE + " 0 R");
  object(GLYPHS, "/Filter /FlateDecode", await deflate(new Uint8Array(65536 * 2).map((_, at) => at % 2)));
  object(FILE, "", blankFont());

  return {
    page({ width, height, picture, words: said = [], links = [] }) {
      const [image, content] = [++last, ++last];
      object(image, "/Type /XObject /Subtype /Image /Width " + picture.width + " /Height " + picture.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /" + picture.filter, picture.bytes);
      // Each word is made as wide as it is in the picture.
      const lines = said.filter(({ text, w, h }) => text && w > 0 && h > 0).map(({ text, x, y, w, h }) => "/F " + number(h) + " Tf " + number((100 * w * 1000) / (text.length * WIDE * h)) + " Tz 1 0 0 1 " + number(x) + " " + number(height - y - h) + " Tm <" + hex(text) + "> Tj");
      object(content, "", ["q " + number(width) + " 0 0 " + number(height) + " 0 0 cm /P Do Q", ...(lines.length ? ["BT 3 Tr", ...lines, "ET"] : [])].join("\n"));
      const notes = links.map(({ url, x, y, w, h }) => object(++last, "/Type /Annot /Subtype /Link /Border [0 0 0] /Rect [" + [x, height - y - h, x + w, height - y].map(number).join(" ") + "] /A << /S /URI /URI " + ascii(url) + " >>"));
      pages.push(object(++last, "/Type /Page /Parent " + PAGES + " 0 R /MediaBox [0 0 " + number(width) + " " + number(height) + "] /Resources << /XObject << /P " + image + " 0 R >> /Font << /F " + FONT + " 0 R >> >> /Contents " + content + " 0 R" + (notes.length ? " /Annots [" + notes.map((id) => id + " 0 R").join(" ") + "]" : "")));
    },
    blob() {
      object(PAGES, "/Type /Pages /Count " + pages.length + " /Kids [" + pages.map((id) => id + " 0 R").join(" ") + "]");
      const start = size;
      put("xref\n0 " + (last + 1) + "\n0000000000 65535 f \n" + places.slice(1).map((at) => String(at).padStart(10, "0") + " 00000 n \n").join(""));
      put("trailer\n<< /Size " + (last + 1) + " /Root " + CATALOG + " 0 R /Info " + INFO + " 0 R >>\nstartxref\n" + start + "\n%%EOF\n");
      return new Blob(parts, { type: "application/pdf" });
    },
  };
}
