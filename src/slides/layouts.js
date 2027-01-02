// The ready layouts of a slide: the boxes each one has, by role. A place is percent of the slide, and
// size is the letters' height in hundredths of the slide's width (cqw), so 6.25 is 80 pixels of 1280. A slide
// keeps the places it was made with, so a change here changes only slides made after it. With middle the words stand in
// the middle of their box, which has room for a second line above and below.
const TITLE = { role: "title", tag: "h2", x: 6, y: 6, w: 88, h: 12, size: 4.375 };

export const LAYOUTS = {
  title: [{ role: "title", tag: "h1", x: 8, y: 17, w: 84, h: 36, size: 6.25, middle: true }, { role: "subtitle", x: 8, y: 54, w: 84, h: 8 }],
  section: [{ role: "title", tag: "h2", x: 8, y: 27, w: 84, h: 30, size: 5, middle: true }, { role: "subtitle", x: 8, y: 58, w: 84, h: 8 }],
  "title-body": [TITLE, { role: "body", x: 6, y: 24, w: 88, h: 66, list: "bullet" }],
  "two-columns": [TITLE, { role: "left", x: 6, y: 24, w: 42, h: 66, list: "bullet" }, { role: "right", x: 52, y: 24, w: 42, h: 66, list: "bullet" }],
  "title-picture": [TITLE, { role: "picture", kind: "image", x: 6, y: 22, w: 88, h: 70 }],
  comparison: [
    TITLE,
    { role: "left-heading", tag: "h3", x: 6, y: 20, w: 42, h: 14, size: 3.125, middle: true },
    { role: "left", x: 6, y: 35, w: 42, h: 55, list: "bullet" },
    { role: "right-heading", tag: "h3", x: 52, y: 20, w: 42, h: 14, size: 3.125, middle: true },
    { role: "right", x: 52, y: 35, w: 42, h: 55, list: "bullet" },
  ],
  "big-number": [{ role: "number", tag: "h2", x: 8, y: 26, w: 84, h: 30, size: 12.5 }, { role: "caption", x: 8, y: 62, w: 84, h: 12 }],
  blank: [],
};
