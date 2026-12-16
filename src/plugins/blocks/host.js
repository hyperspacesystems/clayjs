// What the blocks layer borrows from the modules that own it: richclay's editor and
// saved form, and add-from's data-id maker. Each comes through import(), never a static
// import. The loader has already run both modules, and a static import would move each
// into a chunk shared with this plugin: one more request on every page that loads them
// and has no blocks.
export const host = {};

let borrowed = null;

export const borrow = () => (borrowed ??= Promise.all([import("../richclay.js"), import("../../attrs/add-from.js")]).then(([richclay, addFrom]) => {
  host.RichClay = richclay.RichClay;
  host.fieldForm = richclay.fieldForm;
  host.newId = addFrom.newId;
}));
