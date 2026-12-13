// The Document load ceilings, in bytes as served over the wire (Brotli q4), in one
// module the meter and the tests import: a report and a gate cannot disagree about a
// number, and moving bytes from one load phase to another never moves a ceiling.
export const DOCUMENT_LOAD_BUDGET = Object.freeze({
  readerBrotli: 57_344,           // 56 KiB: sapjs 0.12.0's larger core (2026-12-07, 54,389 measured); was 52.5 KiB: a page's first clay.start calls run before Sap draws it (2026-12-06, 53,596 measured); was 52.25 KiB when clay.start versions and the changed-file notice put 0.3 KiB on every page (2026-12-06, 53,261 measured); was 51.75 KiB, 45 KiB plus 15% (David, Nov 6)
  textEditorBrotli: 364_544,      // 356 KiB: kept parts, the save mode for <html save="marked"> (2026-12-12, 360,505 measured), 352 KiB before it: sapjs 0.12.0's larger core (2026-12-07, 358,985 measured), 350 KiB before it: the edit manifest lists every chunk, lazy ones too; clay.start versions, the changed-file notice and their lazy modules added three (2026-12-06, 357,829 measured); was 357,376 when the page store's code check and the SapJS-aware code walk it shares with AI editing added one (2026-12-03, 356,437 measured); was 356,352 for the block editor's floating drag copy, multi-block drag and visitor pictures notice (2026-11-25, 355,923 measured); was 355,328 for the calculator stale mark's heal and the __meta__ split added one (2026-11-20, 354,371 measured); was 354,304 for the unsaved report HTML Clay's Quit reads added one (2026-11-20, 353,368 measured); was 353,280 for the sheet's lazy features, 352,256 for owned regions
  textEditorStretchBrotli: 266_240, // 260 KiB, reported as reached or not
  maxBuiltDepth: 3,
});
