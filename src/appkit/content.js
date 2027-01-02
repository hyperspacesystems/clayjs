import { deepActiveElement } from "../dom/active-element.js";

// What an app puts into a panel, a dialog or a row of its own, in the kit's look (content-css.js).

// What a <template> of the page holds is in a document of its own. So is a clone of it, which belongs to the app.
const isInTemplate = (root, el) => [...root.querySelectorAll("template")].some(({ content }) => content === el.getRootNode() || isInTemplate(content, el));

// Text stays text, so nobody's words can run as HTML. What belongs to the page, such as a <template>, is copied:
// moved, it would be gone from the file with the next save. An empty part is none, as in [field, isNew && button].
export function contentBox(doc, content, kind = "") {
  const box = doc.createElement("div");
  box.setAttribute("data-app-content", kind);
  // A page that looks again at whatever is typed in it would do so for the kit's fields too, and put back their old words.
  box.addEventListener("input", (event) => event.stopPropagation());
  box.append(...[content].flat().filter((part) => part != null && part !== false).map((part) => {
    if (part.localName === "template") return doc.importNode(part.content, true);
    if (!part.nodeType || !(doc.contains(part) || isInTemplate(doc, part))) return part;
    const copy = doc.importNode(part, true);
    copy.removeAttribute?.("hidden");
    return copy;
  }));
  return box;
}

// Calls back when something of the page is moved into this box, which takes it out of the file. What a <template> holds
// is copied.
export function tellOfMoves(box, onMove) {
  const doc = box.ownerDocument;
  for (const method of ["append", "prepend", "appendChild", "insertBefore", "replaceChildren"]) {
    box[method] = (...parts) => {
      if (parts.some((part) => part?.isConnected && part.ownerDocument.contains(part))) onMove();
      return Element.prototype[method].apply(box, parts.map((part) => (part?.nodeType && isInTemplate(doc, part) ? doc.importNode(part, true) : part)));
    };
  }
  return box;
}

const NAMED = "input, select, textarea";
// An element that the app or a library made has a value too.
const isMade = (el) => el.localName.includes("-") && "value" in el;
// The fields with a name.
export const fieldsIn = (box) => [...box.querySelectorAll("[name]")].filter((el) => el.matches(NAMED) || isMade(el));
const nameOf = (field) => field.getAttribute("name");
const typeOf = (field) => (field.matches(NAMED) ? field.type : "checked" in field ? "checkbox" : "");
const isOff = (field) => field.matches(":disabled") || field.disabled === true;
const kindOf = (field) => (/^(?:checkbox|radio)$/.test(typeOf(field)) ? typeOf(field) : "");
const isButton = (field) => /^(?:submit|button|reset|image)$/.test(typeOf(field));
// The fields with the name of this one. A field to write in that is off is one of them only where all are.
function sharing(box, field) {
  const all = fieldsIn(box).filter((one) => nameOf(one) === nameOf(field) && kindOf(one) === kindOf(field) && !isButton(one));
  const on = all.filter((one) => !isOff(one));
  return on.length && !kindOf(field) ? on : all;
}
// A single box to tick says true or false, and so do several without a value of their own.
const isInList = (box, field) => kindOf(field) !== "radio" && (!kindOf(field) || field.hasAttribute("value")) && sharing(box, field).length > 1;
function valueOf(field) {
  if (kindOf(field) === "checkbox") return field.checked;
  if (field.type === "select-multiple") return [...field.selectedOptions].map(({ value }) => value);
  if (field.type === "file") return field.multiple ? [...field.files] : (field.files[0] ?? null);
  return field.value;
}

// What the fields hold, by name. Several with one name are a list in their order, and for boxes to tick, the list of
// those that are ticked.
export function valuesOf(box) {
  const values = {};
  for (const field of fieldsIn(box)) {
    const [name, kind] = [nameOf(field), kindOf(field)];
    if (!name || isOff(field) || isButton(field)) continue;
    if (kind === "radio") values[name] = field.checked ? field.value : Object.hasOwn(values, name) ? values[name] : null;
    else if (!isInList(box, field)) values[name] = valueOf(field);
    else {
      if (!Array.isArray(values[name])) values[name] = [];
      if (!kind) values[name].push(valueOf(field));
      else if (field.checked) values[name].push(field.value);
    }
  }
  return values;
}

// What a field says before anybody writes in it.
const startOf = ({ options, defaultValue }) => (options ? ([...options].find((option) => option.defaultSelected) ?? [...options].find((option) => !option.matches(":disabled")))?.value : defaultValue);

// The other way around: puts these values into the fields. Where several have one name, a single value is for the first,
// and the fields that a list has nothing for, such as one that is off, say what they said at the start. Answers the names
// that no field has.
export function fillFields(box, values, library = null) {
  const left = new Set(Object.keys(values));
  for (const field of fieldsIn(box)) {
    if (library && field.localName !== library) continue;
    const [name, type] = [nameOf(field), typeOf(field)];
    if (!Object.hasOwn(values, name)) continue;
    left.delete(name);
    if (isButton(field)) continue;
    const at = sharing(box, field).indexOf(field);
    const inList = isInList(box, field);
    const value = values[name];
    const has = (one) => [value].flat().some((each) => String(each) === one);
    // What was stored as text says "false".
    if (type === "checkbox" && !inList) field.checked = Array.isArray(value) ? has(field.value) : Boolean(value) && value !== "false";
    else if (type === "checkbox" || type === "radio") field.checked = has(field.value);
    else if (type === "select-multiple") for (const option of field.options) option.selected = at < 0 ? option.defaultSelected : has(option.value);
    else if (type !== "file") {
      const takesList = field.multiple || Array.isArray(field.value);
      const list = inList || type || !takesList ? [value].flat() : [value];
      // A library's field that holds a list goes on holding one.
      field.value = (list.length > at && at >= 0 ? list[at] : startOf(field)) ?? (takesList ? [] : "");
    }
  }
  // An element whose library is still on its way is filled when it is there.
  for (const el of box.querySelectorAll("[name]")) {
    const name = nameOf(el);
    if (!el.localName.includes("-") || !Object.hasOwn(values, name) || customElements.get(el.localName)) continue;
    left.delete(name);
    customElements.whenDefined(el.localName).then(() => fillFields(box, { [name]: values[name] }, el.localName));
  }
  return [...left];
}

// The field somebody starts in, or what there is in place of one.
const usable = (el) => !el.matches('[type="hidden"]') && !isOff(el) && !el.closest("[hidden]");
export function focusFirst(box, selector, or) {
  const first = [...box.querySelectorAll("[autofocus]"), ...[...box.querySelectorAll("*")].filter((el) => el.matches(selector) || isMade(el))].find(usable);
  first?.focus({ preventScroll: true });
  if (!box.contains(box.getRootNode().activeElement)) or.focus({ preventScroll: true });
}

// What has the keys, also inside a shadow root.
export function focusedIn(doc) {
  const el = deepActiveElement(doc);
  return el && el !== doc.body ? el : null;
}
