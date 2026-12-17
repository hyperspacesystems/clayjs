/**
 * @jest-environment jsdom
 */

// SortableJS comes with a page's first sortable list, not with the edit session: a page
// with none (a blocks page moves its blocks through clay.sortable.move) never downloads it.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let sortable;

beforeAll(async () => {
  document.body.innerHTML = '<main id="page"><p>Words</p></main>';
  sortable = await import("../../src/plugins/sortable.js");
});

test("entering edit on a page with no sortable list fetches no SortableJS, and the first list to arrive does", async () => {
  const lease = await sortable.sortableParticipant().prepare({ generation: 1, isCurrent: () => true });
  lease.enable();
  await wait(300);
  expect(window.Sortable).toBeUndefined();

  document.getElementById("page").insertAdjacentHTML("beforeend", '<ul id="list" sortable><li>A</li><li>B</li></ul>');
  const list = document.getElementById("list");
  for (let i = 0; i < 40 && !window.Sortable?.get(list); i++) await wait(50);
  expect(window.Sortable.get(list)).toBeTruthy();

  lease.dispose();
  expect(window.Sortable.get(list)).toBeFalsy();
});
