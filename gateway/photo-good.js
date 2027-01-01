// Which pictures are good ones (docs/PHOTOS.md, "Good photos"). A guess, and the owner's `pick` wins over it.
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { DIM } from './photo-vec.js';

// Fixed lists, measured on real phone pictures with a margin of 0.01. Changing a word changes HASH, and the
// guesses are then worked out again from the stored vectors.
export const G = ["a photo of people","a photo of a child","a family photo","a photo of a pet","a photo of an animal","a landscape photo","a photo of a beach","a photo of mountains","a photo of a city street","a photo of a building","a photo of a garden with flowers","a photo of a sunset","a photo of a party","a photo of food on a table","a travel photo","a photo of snow","a photo of a forest","a photo of a boat","a photo of a room in a house"];
export const B = ["a screenshot of a phone","a screenshot of a website","a screenshot of a chat","a photo of a computer screen","a photo of a document","a photo of a receipt","a photo of a page of text","handwritten notes","a photo of a label with a serial number","a photo of an identity card","a photo of a bank card","a meme with text","a diagram or a chart","a map","a qr code or a barcode","a photo of a product package","a photo of cables and electronic parts","a photo of a broken part for repair","a photo of a tool or a screw","a blurry dark photo","a close-up photo of a wound or skin","a photo of a naked person","a logo","a photo of a whiteboard","a price tag in a shop"];
// What nobody wants on a shared TV. It is kept further away than the rest, since a wrong one here costs more.
export const N = ["a photo of a naked person","a photo of a nude body","a photo of a person in underwear","a photo of a person in lingerie","a photo of a shirtless person","a sexy pose","a photo of a person in a bathtub","a photo of a person in a shower","a photo of a toilet","a photo of a person lying in bed","a close-up photo of a wound","a close-up photo of bare skin","a photo of blood","a medical photo of a body part","a photo of a surgery","a photo of a dead animal","a photo of a gun","a photo of drugs or pills","a rude hand gesture","a photo of vomit or excrement"];
export const MARGIN = 0.01;
export const UNFIT = 0.02;
// The chance in 1000 that the nudity model gives. It is made to cut at 500. On 400 phone pictures 12% of the good ones have 50 or more.
export const LEWD = 50;
export const HASH = createHash('sha256').update(JSON.stringify([G, B, N, MARGIN, UNFIT, LEWD])).digest('hex').slice(0, 16);

const SHOT = /screen[ _-]?(shot|record|cap)|bildschirmfoto|captura de pantalla/i;
const CAMERA = /^(img|pxl|dsc[nf]?|mvimg|pano|photo)[_-]?\d|^\d{8}[_ -]\d{6}/i;
const int8 = (b) => new Int8Array(b.buffer, b.byteOffset, DIM);

// a picture that is not a good one whatever it looks like: a screenshot by name, a format that a camera does not
// make, a small one, a long thin one (w and h are of the upright picture)
export const ruled = (p) => SHOT.test(`${p.album}/${p.name}`) || ['.png', '.gif', '.webp'].includes(extname(p.path).toLowerCase())
  || Math.min(p.w, p.h) < 720 || Math.max(p.w, p.h) > 2.5 * Math.min(p.w, p.h);

// nearest good description minus nearest one of another list, of a picture vector and the guide {g, b, n: [Int8Array]}
export function margin(vec, guide, k = 'b') {
  const v = int8(vec), top = (l) => Math.max(...l.map((d) => { let s = 0; for (let i = 0; i < DIM; i++) s += v[i] * d[i]; return s / 16129; }));
  return top(guide.g) - top(guide[k]);
}

// 1 or 0. With the AI present (guide given or not) only its reading counts, and a picture it has not read is not good.
// Without it the EXIF of a camera or the name of one does.
export function guess(p, guide, ai) {
  if (ruled(p)) return 0;
  if (!ai) return p.cam || CAMERA.test(p.name) ? 1 : 0;
  // without a reading of the nudity model it is not good (null would pass a plain <)
  if (!guide || p.vec?.length !== DIM || !Number.isInteger(p.lewd) || p.lewd >= LEWD) return 0;
  return margin(p.vec, guide) >= MARGIN && margin(p.vec, guide, 'n') >= UNFIT ? 1 : 0;
}
