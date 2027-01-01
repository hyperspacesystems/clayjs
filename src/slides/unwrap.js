// A formatter breaks a long line in the file and moves it in, which HTML shows as one space. A slide shows the spaces
// somebody typed (white-space: pre-wrap), so the end of a line in the file has to go: here, in the inside of a
// paragraph or a cell. A line break among the words is a <br>. One that is written as &#10; is a line feed for a page,
// which cannot tell the two apart, so it is one here.
const KEEPS = /<(?:pre|script|style|textarea)\b/i;
const WRITTEN = /&(?:#0*10(?!\d);?|#x0*a(?![\da-f]);?|NewLine;)/gi;
const ENDS = /\n|&(?:#|NewLine;)/i;
export const unwrap = (html) =>
  !ENDS.test(html) || KEEPS.test(html) ? html : html.replace(WRITTEN, "\n").replace(/[ \t\f\r]*\n[ \t\f\r\n]*/g, "\n").replace(/\n?(<br\b[^>]*>)\n?/gi, "$1").replace(/^\n|\n$/g, "").replaceAll("\n", " ");

// The same in a page that shows a deck as the file has it.
export function unwrapPage(main) {
  for (const el of main.querySelectorAll("section :is(p, h1, h2, h3, h4, h5, h6, td, th)")) {
    if (!el.textContent.includes("\n")) continue;
    const html = el.innerHTML;
    const one = unwrap(html);
    if (one !== html) el.innerHTML = one;
  }
}
