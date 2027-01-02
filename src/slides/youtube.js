// A video on YouTube. The slide keeps a picture of it in a link to it, so a file without this script still leads to the
// video, and nothing comes from YouTube before somebody plays it: see youtube-player.js.
const HOST = /^(?:(?:(?:www|m|music)\.)?(?:youtube|youtube-nocookie)\.com|youtu\.be)$/;
const PATH = /^(?:embed|shorts|live|v)$/;

export const isYouTube = (node) => node?.props.tag === "figure" && node.props["@data-kind"] === "video";

// { id, start, tall } for the address of a video there, or null. start is in seconds.
export function filmAt(text) {
  let at = null;
  try {
    at = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text);
  } catch {}
  if (!HOST.test(at?.hostname ?? "")) return null;
  const [first = "", second = ""] = at.pathname.split("/").slice(1);
  const id = at.hostname === "youtu.be" ? first : first === "watch" ? at.searchParams.get("v") : PATH.test(first) ? second : "";
  if (!/^[\w-]{11}$/.test(id ?? "")) return null;
  const [, hours = 0, minutes = 0, seconds = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(at.searchParams.get("t") ?? at.searchParams.get("start") ?? "") ?? [];
  return { id, start: hours * 3600 + minutes * 60 + Number(seconds), tall: first === "shorts" };
}
// The video that a press on this element of the page is for.
export function pressedFilm(target) {
  const link = target?.closest?.('figure.obj[data-kind="video"] > a[href]');
  return link && filmAt(link.href) ? link.parentElement : null;
}
export const pageOf = ({ id, start }) => "https://www.youtube.com/watch?v=" + id + (start ? "&t=" + start + "s" : "");
