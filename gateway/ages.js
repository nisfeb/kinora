// Age ratings as a minimum age, the same table and rules as `+ages` and `+age-of`
// in desk/lib/kinora-policy.hoon (ages.test.js checks that the two agree).
// The Hoon library decides who may watch. This copy only orders a list.
export const AGES = {
  g: 0, pg: 10, pg13: 13, r: 17, nc17: 18, x: 18,
  tvy: 0, tvy7: 7, tvy7fv: 7, tvg: 0, tvpg: 10, tv14: 14, tvma: 17,
  u: 0, '12a': 12, '15a': 15, r18: 18,
  al: 0, alle: 0, btl: 0, tp: 0, touspublics: 0,
  k7: 7, k12: 12, k16: 16, k18: 18,
  0: 0, 6: 6, 7: 7, 9: 9, 10: 10, 11: 11, 12: 12, 14: 14, 15: 15, 16: 16, 18: 18,
};

// A rating as printed to its age, or null when any part is unknown. Several
// parts ("TV-14 / 12") take the highest.
export function ageOf(rating) {
  let top = 0;
  for (const raw of String(rating ?? '').split(/[/,;|]/)) {
    let t = raw.toLowerCase();
    const at = t.indexOf(':');
    if (at >= 0) {
      if (at === 0 || at > 24 || !/^[ a-z]*$/.test(t.slice(0, at))) return null;
      t = t.slice(at + 1);
    }
    t = t.replace(/[ \t\-_+.]/g, '');
    for (const p of ['rated', 'fsk', 'ab']) if (t.startsWith(p)) t = t.slice(p.length);
    if (!Object.hasOwn(AGES, t)) return null;
    top = Math.max(top, AGES[t]);
  }
  return top;
}
