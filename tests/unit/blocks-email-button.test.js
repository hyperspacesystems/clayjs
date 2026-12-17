/**
 * @jest-environment jsdom
 */

import { boot, cleanup, press, active, key, caret } from "./helpers/blocks-page.js";

/**
 * An email's bulletproof button keeps two comments side by side: Outlook draws the
 * first, every other client shows the link the second one opens. Opening the button
 * for typing, or pressing Enter after it, must leave both in the saved page, or Outlook
 * shows two buttons.
 */

afterEach(cleanup);

const BUTTON =
  '<!--[if mso]><v:roundrect href="https://example.com"><center>Go</center></v:roundrect><![endif]-->' +
  '<!--[if !mso]><!-- --><a class="button" href="https://example.com" style="display:inline-block">Go</a><!--<![endif]-->';
const BODY = `<main editable="blocks"><table><tbody>
  <tr><td style="padding:0 0 16px"><p style="margin:0">Before</p></td></tr>
  <tr><td style="padding:0 0 16px">${BUTTON}</td></tr>
  <tr><td style="padding:0 0 16px"><p style="margin:0">After</p></td></tr>
</tbody></table></main>`;

const outlookOpeners = (html) => html.split("<!--[if !mso]><!-- -->").length - 1;

test("opening an email button and pressing Enter after it keeps its Outlook comments", async () => {
  const clay = await boot(BODY);
  const before = clay.getHTML();
  expect(outlookOpeners(before)).toBe(1);
  const link = document.querySelector("a.button");
  await press(link);
  expect(active()).toHaveLength(1);
  expect(outlookOpeners(clay.getHTML())).toBe(1);
  caret(link.firstChild, 2);
  await key(active()[0], "Enter");
  expect(outlookOpeners(clay.getHTML())).toBe(1);
  await clay.undo.undo();
  expect(clay.getHTML()).toBe(before);
});
