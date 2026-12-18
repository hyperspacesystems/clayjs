import * as Y from "../../../src/vendor/yjs.vendor.js";
import { seedValue } from "../../../src/page/ybind/seed.js";
import { docFromValue, enc } from "../../../src/page/ybind/provider.js";
import { blocksFromPageValues } from "../../../src/page/ybind/decode.js";
import { project, revOf } from "../../../src/page/projection.js";
import { outsideClient } from "../../../src/page/ybind/catch-up.js";
import { catchUpFile } from "../../../src/server/rooms/page-catch-up.js";
import { inspectPage } from "../../../src/server/rooms/page-admission.js";

const createDocument = () => document.implementation.createHTMLDocument("");
const textOf = (value) => project(blocksFromPageValues([value])).map((block) => block.c);

// A host catches an outside edit up against the saved state while a room holds typing made since:
// the room merges the update, and typing inside the text the edit replaced splits the run the
// update's text-delete record names.
test("a catch-up merges with typing made inside the text it replaces", () => {
  const saved = seedValue([{ id: "p", t: "paragraph", text: "kept" }]);
  const tag = `<script type="application/json" clay="live" merge="blockeditor">${JSON.stringify(saved)}</script>`;
  const html = `<!doctype html><html><body><article data-blockeditor data-rev="${revOf(project(blocksFromPageValues([saved])))}"><p data-id="p">outside</p></article></body></html>`;
  const out = catchUpFile({ tag, html, createDocument, clientID: outsideClient("generation", "writer") });
  expect(out.kind).toBe("edited");

  const room = docFromValue(saved, { strict: true });
  room.clientID = 100;
  const before = Y.encodeStateVector(room);
  room.getText("flow").insert(2, "X");
  const typed = enc(Y.encodeStateAsUpdateV2(room, before));
  room.destroy();

  const caught = inspectPage(out.tag).tags[0][1];
  expect(textOf({ ...caught, y: { ...caught.y, "u100-1-0": typed } })).toEqual(["Xoutside"]);
});
