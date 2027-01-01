// The cheapest way to play a file that the client can take.
// Gives {mode, video, audio, height, burn}:
//   mode    direct, remux (video is copied) or transcode
//   video   copy or transcode
//   audio   {n, copy} where n is the place in info.audio, or null for none
//   height  the height to encode at, or null for the source's
//   burn    the image subtitle to draw into the picture, or null

const EIGHT_BIT = /^(yuvj?4(20|22|44)p|nv12|gray)$/;
const NATIVE = { mp4: ['h264', 'hevc', 'av1', 'vp9'], mov: ['h264', 'hevc'], webm: ['vp9', 'av1'] };

// Browsers do not deinterlace a copied picture, so it would show combing.
function videoCopy(v, caps) {
  if (v.interlaced) return false;
  switch (v.codec) {
    case 'h264': return !!caps.h264 && v.level / 10 <= Number(caps.h264) && EIGHT_BIT.test(v.pixFmt) && !/^High (10|4:)/.test(v.profile);
    case 'hevc': return !!caps.hevc;
    case 'av1': return !!caps.av1;
    case 'vp9': return !!caps.vp9;
    default: return false;
  }
}

function audioCopy(a, caps) {
  switch (a.codec) {
    case 'aac': return !!caps.aac;
    case 'opus': return !!caps.opus;
    case 'ac3': case 'eac3': return !!caps.ac3;
    case 'mp3': return true;
    default: return false;
  }
}

export function decide(info, caps, { height = null, maxHeight = null, audio = null, sub = null, remote = false, encode = false } = {}) {
  const v = info.video;
  if (!v) throw new Error('no video');
  caps = caps ?? {};
  // The quality menu and a friend's limit are hard. The client's maxHeight is its screen: it only
  // picks the size of a picture that is made anyway, and never turns a copy into an encode.
  const hard = Math.min(height ?? Infinity, maxHeight ?? Infinity);
  const small = hard < v.height;

  const dflt = Math.max(0, info.audio.findIndex((a) => a.default));
  const n = Number.isInteger(audio) && audio >= 0 && audio < info.audio.length ? audio : dflt;
  const a = info.audio[n] ?? null;
  const burn = Number.isInteger(sub) && info.subs[sub]?.kind === 'image' ? info.subs[sub] : null;

  const vc = !encode && !small && !burn && videoCopy(v, caps);
  const ac = !!a && audioCopy(a, caps);
  const limit = Math.min(hard, caps.maxHeight || Infinity);
  const direct = !remote && vc && (!a || (ac && n === dflt)) && NATIVE[info.container]?.includes(v.codec);
  // a browser plays MP3 in a plain file, and refuses it in the parts of a stream
  const out = { video: vc ? 'copy' : 'transcode', audio: a && { n, copy: ac && (!!direct || a.codec !== 'mp3') }, height: !vc && limit < v.height ? Math.floor(limit / 2) * 2 : null, burn };
  return { mode: direct ? 'direct' : vc ? 'remux' : 'transcode', ...out };
}

// The place of the copy to play when the viewer chose none. infos has the tallest first. One that needs no
// conversion wins, unless its picture is much smaller than the viewer would get from the tallest.
export function preferred(infos, caps, { height = null, maxHeight = null } = {}) {
  const enough = Math.min(infos[0]?.video?.height ?? 0, height ?? Infinity, maxHeight ?? Infinity, caps?.maxHeight || Infinity, 1080) / 1.5;
  const i = infos.findIndex((x) => x.video && x.video.height >= enough && decide(x, caps, { height, maxHeight }).video === 'copy');
  return Math.max(0, i);
}

// What a browser plays as it is. The type comes from what is inside the file, never from its name.
const PCM = /^pcm_(u8|s16le|s24le|f32le)$/;
function direct(info, a, caps) {
  switch (info.container) {
    case 'mp3': return a.codec === 'mp3' ? 'audio/mpeg' : null;
    case 'mp4': return a.codec === 'aac' && caps.aac ? 'audio/mp4' : null;
    case 'aac': return a.codec === 'aac' && caps.aac ? 'audio/aac' : null;
    case 'flac': return a.codec === 'flac' && caps.flac ? 'audio/flac' : null;
    // a browser that plays opus plays an ogg file, and one that does not may lack vorbis too
    case 'ogg': return (a.codec === 'opus' || a.codec === 'vorbis') && caps.opus ? 'audio/ogg' : null;
    case 'wav': return PCM.test(a.codec) ? 'audio/wav' : null;
    default: return null;
  }
}

// The same for a file with only sound. No height applies. AAC and Opus are
// copied, all else becomes AAC at 256 kbit/s. Gives {mode, video: null, audio, height: null, burn: null, type}
// where type is set for direct only.
export function sound(info, caps, { audio = null, remote = false } = {}) {
  caps = caps ?? {};
  const dflt = Math.max(0, info.audio.findIndex((a) => a.default));
  const n = Number.isInteger(audio) && audio >= 0 && audio < info.audio.length ? audio : dflt;
  const a = info.audio[n];
  if (!a) throw new Error('no audio');
  const copy = (a.codec === 'aac' && !!caps.aac) || (a.codec === 'opus' && !!caps.opus);
  const type = !remote && n === dflt ? direct(info, a, caps) : null;
  // 44.1 kHz and its halves and doubles stay in that family
  const rate = a.rate && a.rate % 11025 === 0 ? 44100 : 48000;
  return { mode: type ? 'direct' : copy ? 'remux' : 'transcode', video: null, audio: { n, copy, rate }, height: null, burn: null, type };
}
