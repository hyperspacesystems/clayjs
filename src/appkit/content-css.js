import { FONT_SANS, MEDIA, RULES, TOKENS } from "../ui/bevel.js";
import { tokenRules } from "../ui/theme-parts.js";

const CONTENT = "data-app-content";

// What an app puts into a panel, a dialog or a row of its own: plain labels, fields and buttons, which have the
// kit's look with no class and no CSS. This goes into the kit's shadow roots, where the page's CSS does not reach.
export function contentCss(theme) {
  const inside = `[${CONTENT}]`;
  const block = (selector, ...lists) => `${inside} ${selector} { ${lists.flat().join("; ")} }`;
  const plain = ':is(input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="submit"], [type="button"]), select, textarea)';
  return [
    `${inside} { font: 13px/1.5 ${FONT_SANS}; }`,
    block(":is(p, ul, ol, h2, h3)", "margin:0 0 10px"),
    block(":is(h2, h3)", `font:600 13px/1.3 ${FONT_SANS}`),
    block("label", "display:grid", "gap:4px", "margin:0 0 12px", `font:500 12.5px/1.3 ${FONT_SANS}`, `color:${TOKENS["ink-2"]}`, tokenRules(theme, "text")),
    block('label:has(> :is([type="checkbox"], [type="radio"]))', "display:flex", "align-items:center", "gap:8px"),
    block(':is([type="checkbox"], [type="radio"], [type="range"])', `accent-color:${TOKENS.brass}`, "margin:0"),
    block(plain, "box-sizing:border-box", RULES.input, tokenRules(theme, "input")),
    block(`${plain}:hover`, RULES.inputHover, tokenRules(theme, "input", "hover")),
    block(`${plain}:focus-visible`, RULES.inputFocus, tokenRules(theme, "input", "focus")),
    block("textarea", "block-size:auto", "padding:8px 10px", "line-height:1.5", "resize:vertical"),
    block("button", RULES.button, RULES.buttonSmall, tokenRules(theme, "button.default")),
    block("button:hover", RULES.buttonHover, tokenRules(theme, "button.default", "hover")),
    block("button:active", RULES.buttonActive),
    block("button:disabled", RULES.buttonDisabled, tokenRules(theme, "button.default", "disabled")),
    block("button:focus-visible", `outline:2px solid ${TOKENS.brass}`, "outline-offset:1px"),
    block("a", `color:${TOKENS.brass}`),
    `[${CONTENT}="row"] { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 8px; }`,
    `[${CONTENT}="row"]:empty { display: none; }`,
    `[${CONTENT}="row"] :is(label, ${plain}) { margin: 0; inline-size: auto; }`,
    `@media (pointer: coarse) { ${inside} ${plain} { ${MEDIA.coarseInput.join("; ")} } ${inside} button { min-block-size: 44px } }`,
  ].join("\n");
}
