// A formatter breaks a long line in the file and moves it in, which HTML shows as one space. A slide shows the spaces
// somebody typed (white-space: pre-wrap), so the end of a line in the file has to go: here, in the inside of a
// paragraph or a cell. A line break among the words is a <br>. One that is written as &#10; is a line feed for a page,
// which cannot tell the two apart, so it is one here.
// A server reads decks with this too, so each step goes over the words once, however long they are.
const KEEPS = /<(?:pre|script|style|textarea)\b/i;
const WRITTEN = /&(?:#0*10(?!\d);?|#x0*a(?![\da-f]);?|NewLine;)/gi;
const ENDS = /\n|&(?:#|NewLine;)/i;
const BREAK = /^<br\b/i;
// The ends of lines, and the tags that show nothing of their own.
const PIECES = /(\n|<br\b[^<>]*>|<\/?(?:a|abbr|b|big|cite|code|del|em|font|i|ins|kbd|mark|q|s|small|span|strike|strong|sub|sup|u)(?:\s(?:"[^"]*"|'[^']*'|[^"'<>])*)?>)/i;

// As in a page, ends of lines with only such tags between them are one space, and there is none at the start, at the end
// and beside a line break. The space stands outside of a link or a bold word.
function asSpaces(html) {
  const out = [];
  let space = -1; // where the space is that nothing came after yet, but tags
  let isOver = true; // there is a space already, or nothing to keep apart
  let last = "";
  const take = () => space >= 0 && (out[space] = "");
  for (const piece of html.split(PIECES)) {
    if (!piece) continue;
    const isClose = piece.startsWith("</");
    if (piece === "\n") {
      if (isOver) continue;
      take();
      space = out.push(" ") - 1;
    } else {
      if (BREAK.test(piece)) {
        take();
        [space, isOver] = [-1, true];
      } else if (!PIECES.test(piece) || (isClose && /^<[^/]/.test(last))) {
        // Words, or an element with nothing in it, such as a dot of a color.
        if (piece.startsWith(" ")) take();
        [space, isOver] = [-1, piece.endsWith(" ")];
      } else if (!isClose && space >= 0) isOver = true;
      out.push(piece.replaceAll("\n", " "));
    }
    last = piece;
  }
  take();
  return out.join("");
}

export const unwrap = (html) =>
  !ENDS.test(html) || KEEPS.test(html) ? html : asSpaces(html.replace(WRITTEN, "\n").replace(/[ \t\f\r\n]+/g, (run) => (run.includes("\n") ? "\n" : run)));

// The same in a page that shows a deck as the file has it.
export function unwrapPage(main) {
  for (const el of main.querySelectorAll("section :is(p, h1, h2, h3, h4, h5, h6, td, th)")) {
    if (!el.textContent.includes("\n")) continue;
    const html = el.innerHTML;
    const one = unwrap(html);
    if (one !== html) el.innerHTML = one;
  }
}
