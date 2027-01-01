// A picture somebody chose, dropped or pasted. It goes to the host as a file of its own where the host takes
// files. Where it does not, it is kept in the page, and made smaller first when it is large.
const AS_IS = 350 * 1024;
const LARGEST = 1920;
const LARGEST_FILE = 4096;
const SHOWN = /^image\/(?:png|jpeg|webp|gif|avif|svg\+xml)$/;

export const isPicture = (file) => Boolean(file) && /^image\//.test(file.type);
export const picturesIn = (data) => [...(data?.files ?? [])].filter(isPicture);
// A file copied in a folder brings its name along as text, and a picture copied from a document its HTML.
export const isPictureFile = (data) => picturesIn(data).length > 0 && !data.getData("text/html");

const asText = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// The picture as an element, or null when this browser cannot show it.
export const load = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

const seeThrough = (context, { width, height }) => {
  const { data } = context.getImageData(0, 0, width, height);
  for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
  return false;
};
function redraw(img, width, height, largest = LARGEST) {
  const scale = Math.min(1, largest / Math.max(width, height));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.round(width * scale), Math.round(height * scale)];
  const context = canvas.getContext("2d");
  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  const webp = canvas.toDataURL("image/webp", 0.85);
  // Safari writes no WebP, and gives a PNG instead.
  if (webp.startsWith("data:image/webp") || seeThrough(context, canvas)) return webp;
  return canvas.toDataURL("image/jpeg", 0.85);
}

function asFile(src, name) {
  const [, type, data] = /^data:([^;]+);base64,(.*)$/s.exec(src);
  return new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], name.replace(/\.\w+$/, "") + "." + type.slice(6).replace("jpeg", "jpg"), { type });
}

// { src, width, height, smaller }: smaller says that it is in the page, and not as large as the file was. Null
// when it is no picture this browser can show.
//   upload(file)   clay.upload, which answers { ok, uploads: [{ url }] } and never throws
export async function takePicture(file, { upload = null } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const img = await load(url);
    if (!img) return null;
    // A drawing with no size of its own.
    const [width, height] = [img.naturalWidth || 640, img.naturalHeight || 360];
    // Safari shows a photo from an iPhone (HEIC), and most other browsers do not.
    const shows = SHOWN.test(file.type);
    const sent = upload ? await upload(shows ? file : asFile(redraw(img, width, height, LARGEST_FILE), file.name)) : null;
    const [first] = sent?.ok ? sent.uploads ?? [] : [];
    if (first?.url) return { src: first.url, width, height, smaller: false };
    const asIs = file.size <= AS_IS && shows;
    return { src: asIs ? await asText(file) : redraw(img, width, height), width, height, smaller: file.size > AS_IS };
  } finally {
    URL.revokeObjectURL(url);
  }
}
