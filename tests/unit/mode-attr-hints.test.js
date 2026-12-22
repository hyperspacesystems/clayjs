/**
 * @jest-environment jsdom
 */
import { jest } from "@jest/globals";
import { warnAboutDeadModeAttributes } from "../../src/core/mode-attr-hints.js";

const warnings = (html) => {
  document.body.innerHTML = html;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    warnAboutDeadModeAttributes();
    return warn.mock.calls.map(([text, element]) => [element.id, text]);
  } finally {
    warn.mockRestore();
  }
};

it("names a mode attribute ClayJS does not have, once, and the one that hides a control from visitors", () => {
  const found = warnings(`
    <button id="first" viewmode:hidden>Add</button>
    <button id="second" viewmode:hidden>Remove</button>
    <p id="third" editmode:show="true">Note</p>`);

  expect(found.map(([id]) => id)).toEqual(["first", "third"]);
  expect(found[0][1]).toContain('no "viewmode:hidden" attribute');
  expect(found[0][1]).toContain('show-when:editmode="true"');
});

it("says where the code of editmode:onclick goes when the element has none", () => {
  const found = warnings('<button id="value" editmode:onclick="add()">Add</button>');

  expect(found).toHaveLength(1);
  expect(found[0][1]).toContain("inert-onclick");
});

it("says nothing about a page that spells every mode attribute right", () => {
  expect(warnings(`
    <p editmode:contenteditable inert-contenteditable>Text</p>
    <button editmode:onclick inert-onclick="add()">Served</button>
    <button editmode:onclick onclick="add()">Turned on</button>
    <script editmode:resource type="inert/text/javascript"></script>
    <input viewmode:disabled disabled><input viewmode:readonly readonly>
    <button show-when:editmode="true">Editors only</button>`)).toEqual([]);
});
