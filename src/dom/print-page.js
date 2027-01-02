// Safari puts window.print() off until the page has loaded everything, and a page with a live connection never has.
// The command of the same name does not wait. Firefox does not have it.
export function printPage(win = window) {
  if (!win.document.execCommand?.("print")) win.print();
}
