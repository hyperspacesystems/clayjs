import { openCustomColorDialog, recentColors, rememberColor } from "../appkit/colors.js";
import { SWATCHES } from "../ui/bevel-menu.js";
import { COLORS } from "./themes.js";

// What the menus for a color and for a border hold.
const COLOR_NAMES = { ink: "Text", soft: "Secondary text", accent: "Accent 1", second: "Accent 2", line: "Lines", bg: "Background" };
const WIDTHS = { thin: ["Thin", "0.15cqw"], medium: ["Medium", "0.3cqw"], thick: ["Thick", "0.6cqw"] };
const STYLES = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
const SEP = { type: "separator" };

//   colorOf(value)   a color of the theme as the deck has it
//   dialog           what openCustomColorDialog needs of the app
export function createColorMenus({ win, colorOf, dialog }) {
  const swatches = (label, colors, current, onSelect, more) => ({ type: "swatches", label, colors, current: current ?? "", onSelect, ...more });
  // The theme's colors go first: what has one of them changes along with the theme.
  function palette(current, pick) {
    const recent = recentColors(win).map((hex) => ({ hex, label: hex }));
    const custom = () => openCustomColorDialog({ ...dialog, onConfirm: (hex) => (rememberColor(win, hex), pick(hex)) });
    return [
      swatches("Theme colors", COLORS.map(({ name, value }) => ({ value, hex: colorOf(value) ?? "#808080", label: COLOR_NAMES[name] })), current, pick, { note: "These colors change when you choose another theme." }),
      SEP,
      swatches("Standard colors", SWATCHES, current, pick),
      ...(recent.length ? [SEP, swatches("Recent colors", recent, current, pick)] : []),
      SEP,
      { id: "custom-color", label: "Custom...", run: custom },
    ];
  }
  return {
    colors: ({ current, pick, reset }) => [...palette(current, pick), { id: "reset", label: reset, run: () => pick(null) }],
    // border is as the deck has it, such as "0.3cqw solid #1D5B79", and set gets what changes of it, or null for none.
    borders({ border, set }) {
      const [, width, style, color] = /^(\S+)\s+(\S+)\s+(.+)$/.exec(border ?? "") ?? [];
      return [
        ...palette(color, (to) => set({ color: to })),
        SEP,
        ...Object.entries(WIDTHS).map(([id, [label, to]]) => ({ id: "border-" + id, label, checked: width === to, run: () => set({ width: to }) })),
        SEP,
        ...Object.entries(STYLES).map(([to, label]) => ({ id: "border-" + to, label, checked: style === to, run: () => set({ style: to }) })),
        SEP,
        { id: "border-none", label: "No border", run: () => set(null) },
      ];
    },
  };
}
