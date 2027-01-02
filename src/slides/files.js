// Which files a clipboard or a drop brings, and which things on a slide play. What is done with them is in pictures.js
// and media.js, which are fetched when there is one to add.
const ENDINGS = { video: /\.(?:mp4|m4v|mov|webm|ogv)$/i, audio: /\.(?:mp3|m4a|wav|ogg|oga|aac|flac|opus)$/i };

export const isMedia = (node) => node?.props.tag === "video" || node?.props.tag === "audio";

export const isPicture = (file) => Boolean(file) && /^image\//.test(file.type);
export const picturesIn = (data) => [...(data?.files ?? [])].filter(isPicture);
// A file copied in a folder brings its name along as text, and a picture copied from a document its HTML.
const isPictureFile = (data) => picturesIn(data).length > 0 && !data.getData("text/html");

const isMediaFile = (file) => Boolean(file) && (/^(?:video|audio)\//.test(file.type) || (!file.type && Object.values(ENDINGS).some((ending) => ending.test(file.name ?? ""))));
export const mediaIn = (data) => [...(data?.files ?? [])].filter(isMediaFile);
// Whether a file is meant to have a picture. Firefox calls every .ogg a video.
export const isFilm = ({ name = "", type }) => ENDINGS.video.test(name) || (type.startsWith("video/") && !ENDINGS.audio.test(name));
// A clipboard with files and nothing else. Their names stand in it as text.
export const isFiles = (data) => isPictureFile(data) || (mediaIn(data).length > 0 && !data.getData("text/html"));
