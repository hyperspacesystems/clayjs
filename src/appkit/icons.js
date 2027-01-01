import { protectIcon } from "../ui/bevel-controls.js";
import { set } from "../lib/hostile-css.js";

export const svgFill = (d) => `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
// The apps' icons: one 24 px line set, drawn at 18 px.
export const line = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const CARET = '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 3.6 5 6.4l2.8-2.8"/></svg>';
// A color tool's bar under its glyph shows the color in use.
export const COLOR_BAR = '<rect data-bar="" x="4" y="19" width="16" height="2.6" rx=".6" fill="currentColor" stroke="none"/>';

// Phosphor's paint bucket, in a box that leaves room for the color bar.
const BUCKET = "M234.53,139.07a8,8,0,0,0,3.13-13.24L122.17,10.34a8,8,0,0,0-11.31,0L70.25,51,45.65,26.34A8,8,0,0,0,34.34,37.66l24.6,24.6L15,106.17a24,24,0,0,0,0,33.94L99.89,225a24,24,0,0,0,33.94,0l78.49-78.49Zm-32.19-5.24-79.83,79.83a8,8,0,0,1-11.31,0L26.34,128.8a8,8,0,0,1,0-11.31L70.25,73.57l29.12,29.12a28,28,0,1,0,11.31-11.32L81.57,62.26l35-34.95L217.19,128l-11.72,3.9A8.09,8.09,0,0,0,202.34,133.83Zm-86.83-26.31,0,0a13.26,13.26,0,1,1-.05.06S115.51,107.53,115.51,107.52Zm123.15,56a8,8,0,0,0-13.32,0C223.57,166.23,208,190.09,208,208a24,24,0,0,0,48,0C256,190.09,240.43,166.23,238.66,163.56ZM232,216a8,8,0,0,1-8-8c0-6.8,4-16.32,8-24.08,4,7.76,8,17.34,8,24.08A8,8,0,0,1,232,216Z";

// The tools most apps share, drawn once so Undo or Bold looks the same in every app. A command with
// one of these names has its drawing without asking.
export const ICONS = {
  undo: line('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: line('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  bold: line('<path d="M7 5h5.8a3.5 3.5 0 0 1 0 7H7V5Zm0 7h6.8a3.5 3.5 0 0 1 0 7H7v-7Z"/>'),
  italic: line('<path d="M10 5h6M8 19h6M13.5 5l-3 14"/>'),
  underline: line('<path d="M7 4.5v6.5a5 5 0 0 0 10 0V4.5M6 20h12"/>'),
  strikethrough: line('<path d="M4 12h16"/><path d="M15.6 7.5c-.6-1.4-2-2.2-3.7-2.2-2.2 0-3.7 1.1-3.7 2.6 0 1.4 1.1 2.1 3.3 2.6M8 16.3c.6 1.5 2.1 2.4 4.1 2.4 2.4 0 4-1.2 4-2.9 0-1-.5-1.8-1.6-2.3"/>'),
  "text-color": line('<path d="M7.5 15.5 12 4.8l4.5 10.7M9.1 12h5.8"/>' + COLOR_BAR),
  "fill-color": line(`<svg x="3" y="0" width="17" height="17" viewBox="0 0 256 256"><path d="${BUCKET}" fill="currentColor" stroke="none"/></svg>${COLOR_BAR}`),
  "align-left": line('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'),
  "align-center": line('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'),
  "align-right": line('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
  search: line('<circle cx="10.5" cy="10.5" r="5.5"/><path d="m14.6 14.6 4.9 4.9"/>'),
  more: line('<circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none"/>'),
};

// Bevel controls rebuild their inline style on each state change; pinned declarations survive it.
export function pinStyle(el, props) {
  if (el.pin) el.pin(props);
  else for (const [prop, value] of Object.entries(props)) set(el, prop, value);
}

export function appendSvg(parent, markup, size) {
  const holder = parent.ownerDocument.createElement("span");
  holder.innerHTML = markup;
  const svg = holder.firstElementChild;
  if (svg) {
    protectIcon(svg, size);
    parent.append(svg);
  }
  return svg;
}
