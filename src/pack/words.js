// Every text a person reads when a page is downloaded.
const count = (n, one, many) => (n === 1 ? one : `${n.toLocaleString("en-US")} ${many}`);
const size = (bytes) => `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`;

export const WORDS = {
  working: (name) => `Getting ${name} ready…`,
  done: (name, entries) => (entries ? `Downloaded ${name} with ${count(entries, "1 entry", "entries")}.` : `Downloaded ${name}.`),
  stays: (n) => count(n, "1 file stays on the web, so it shows only with internet.", "files stay on the web, so they show only with internet."),
  smallerTitle: "The photos are too large for one file",
  smaller: ({ photos, bytes, side }) => `One HTML file has room for ${count(photos, "the photo", "photos")} at ${side} pixels wide, about ${size(bytes)} in total. The page on the web keeps the full-size photos.`,
  smallerFile: "Download one file",
  smallerZip: "Zip with full-size photos",
  largeTitle: "This page is too large for one file",
  large: "A zip has the page with everything it shows, at full size. Unzip it before you open the page.",
  largeZip: "Download zip",
  largeFile: "HTML file that needs internet",
};
