// The looks a deck can have. A theme is saved as values on the deck, so a file shows it without this app, and
// a theme that is taken out of this list stays as it is in the decks that have it. What a person colors
// names the theme's own colors, so it changes along with the theme.
//   bg, ink, soft   the slide, its words, and words that matter less
//   accent, on      shapes, and words on them
//   second, line    a second color, and thin lines
const SANS = "system-ui, sans-serif";
const SERIF = "Charter, 'Iowan Old Style', Georgia, serif";
const ROUND = "ui-rounded, 'Hiragino Maru Gothic ProN', Quicksand, system-ui, sans-serif";
const CONDENSED = "'Avenir Next Condensed', 'Arial Narrow', 'Roboto Condensed', system-ui, sans-serif";

export const THEMES = {
  plain: { title: "Simple", bg: "#F6F7F9", ink: "#141821", soft: "#525C6E", accent: "#1D5B79", on: "#F6F7F9", second: "#B4552D", line: "#C5CCD8", font: SANS, head: SANS },
  night: { title: "Night", bg: "#12151C", ink: "#ECEFF4", soft: "#A3ADBF", accent: "#6FB7E0", on: "#12151C", second: "#E5A55D", line: "#39414F", font: SANS, head: SANS },
  paper: { title: "Paper", bg: "#F7F3EA", ink: "#2A2520", soft: "#6B5F52", accent: "#A8452C", on: "#F9F5EE", second: "#3E6259", line: "#D9CFBD", font: SERIF, head: SERIF },
  meadow: { title: "Meadow", bg: "#EFF4ED", ink: "#16241C", soft: "#4B6054", accent: "#2F6B4A", on: "#F1F6EF", second: "#8A5A17", line: "#C3D1C4", font: ROUND, head: ROUND },
  harbor: { title: "Harbor", bg: "#1F3A5F", ink: "#F1F5FA", soft: "#B9C8DC", accent: "#F2B84B", on: "#1B2A40", second: "#8CC8D9", line: "#4C6A92", font: SANS, head: SERIF },
  signal: { title: "Signal", bg: "#F3D34A", ink: "#1B1A17", soft: "#4D4518", accent: "#A92E18", on: "#FBF3D0", second: "#1F4E68", line: "#1B1A17", font: SANS, head: CONDENSED },
};

const NAMES = { bg: "--slide-bg", ink: "--slide-ink", soft: "--slide-soft", accent: "--slide-accent", on: "--slide-on-accent", second: "--slide-second", line: "--slide-line", font: "--slide-font", head: "--slide-head-font" };
export const COLORS = ["ink", "soft", "accent", "second", "line", "bg"].map((name) => ({ name, value: "var(" + NAMES[name] + ")" }));

export const themeProps = (name) => ({ "@data-theme": name, ...Object.fromEntries(Object.entries(NAMES).map(([key, css]) => ["css:" + css, THEMES[name][key]])) });
