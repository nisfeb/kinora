// Which pictures are good ones (docs/PHOTOS.md, "Good photos"). A guess, and the owner's `pick` wins over it.
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { DIM } from './photo-vec.js';

// Two fixed lists, measured on real phone pictures with a margin of 0.01. Changing a word changes HASH, and the
// guesses are then worked out again from the stored vectors.
export const G = ["a photo of people","a photo of a child","a family photo","a photo of a pet","a photo of an animal","a landscape photo","a photo of a beach","a photo of mountains","a photo of a city street","a photo of a building","a photo of a garden with flowers","a photo of a sunset","a photo of a party","a photo of food on a table","a travel photo","a photo of snow","a photo of a forest","a photo of a boat","a photo of a room in a house"];
export const B = ["a screenshot of a phone","a screenshot of a website","a screenshot of a chat","a photo of a computer screen","a photo of a document","a photo of a receipt","a photo of a page of text","handwritten notes","a photo of a label with a serial number","a photo of an identity card","a photo of a bank card","a meme with text","a diagram or a chart","a map","a qr code or a barcode","a photo of a product package","a photo of cables and electronic parts","a photo of a broken part for repair","a photo of a tool or a screw","a blurry dark photo","a close-up photo of a wound or skin","a photo of a naked person","a logo","a photo of a whiteboard","a price tag in a shop"];
export const HASH = createHash('sha256').update(JSON.stringify([G, B])).digest('hex').slice(0, 16);
export const MARGIN = 0.01;

const SHOT = /screen[ _-]?(shot|record|cap)|bildschirmfoto|captura de pantalla/i;
const CAMERA = /^(img|pxl|dsc[nf]?|mvimg|pano|photo)[_-]?\d|^\d{8}[_ -]\d{6}/i;
const int8 = (b) => new Int8Array(b.buffer, b.byteOffset, DIM);

// a picture that is not a good one whatever it looks like: a screenshot by name, a format that a camera does not
// make, a small one, a long thin one (w and h are of the upright picture)
export const ruled = (p) => SHOT.test(`${p.album}/${p.name}`) || ['.png', '.gif', '.webp'].includes(extname(p.path).toLowerCase())
  || Math.min(p.w, p.h) < 720 || Math.max(p.w, p.h) > 2.5 * Math.min(p.w, p.h);

// nearest good description minus nearest bad one, of a picture vector and the guide {g: [Int8Array], b: [Int8Array]}
export function margin(vec, guide) {
  const v = int8(vec), top = (l) => Math.max(...l.map((d) => { let s = 0; for (let i = 0; i < DIM; i++) s += v[i] * d[i]; return s / 16129; }));
  return top(guide.g) - top(guide.b);
}

// 1 or 0. With the AI present (guide given or not) only its reading counts, and a picture it has not read is not good.
// Without it the EXIF of a camera or the name of one does.
export function guess(p, guide, ai) {
  if (ruled(p)) return 0;
  if (!ai) return p.cam || CAMERA.test(p.name) ? 1 : 0;
  return guide && p.vec?.length === DIM && margin(p.vec, guide) >= MARGIN ? 1 : 0;
}
