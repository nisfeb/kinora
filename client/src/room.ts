// The pure part of watching together (docs/TOGETHER.md, "Staying together"). No page, no timers.
// Places are in milliseconds, and `now` and `at` are readings of one monotonic clock, also in ms.
export type Seat = { ship: string; n: number }
export type Place = { play: boolean; pos: number; age: number; open: boolean; may: boolean; seats: Seat[]; hold: string[]; seq?: number }
export type Act = null | 'play' | 'pause' | 'leave' | { seek: number }
// What one answer says, and when it arrived. A held room does not move, whatever `play` says.
export type Sample = { play: boolean; pos: number; age: number; held: boolean; at: number }

export const NEAR = 150     // closer than this, do nothing
export const FAR = 2000     // further than this, seek
export const STOP = 40      // a nudge goes on until the gap is this small, so that it does not flap at NEAR
export const NUDGE = 0.05
const KEEP = 5              // how many recent answers are kept
const AGREE = 5000

export const sample = (p: Pick<Place, 'play' | 'pos' | 'hold'> & { age?: number }, at: number): Sample =>
  ({ play: p.play, pos: p.pos, age: p.age ?? 0, held: p.hold.length > 0, at })
export const moves = (s: Sample) => s.play && !s.held

// Where the room is now, by one answer. It was `age` old when it reached the gateway and has been here since `at`.
export const placeAt = (s: Sample, now: number) => s.pos + (moves(s) ? s.age + Math.max(0, now - s.at) : 0)

// A message can only be late, never early, so of the answers since the last change the one furthest ahead is the truest.
export const best = (win: Sample[], now: number) => Math.max(...win.map(s => placeAt(s, now)))

// The window of recent answers. A change starts a new one: play or hold flips, or the answer is far from the best so far (a seek).
// The caller starts a new window itself on an act of its own user.
export function admit(win: Sample[], s: Sample, now: number): Sample[] {
  const last = win[win.length - 1]
  const change = !last || last.play !== s.play || last.held !== s.held || Math.abs(placeAt(s, now) - best(win, now)) > FAR
  return [...(change ? [] : win), s].slice(-KEEP)
}

// Does an answer show what the user just did? An answer from before the act may come late, for a room on another ship.
export function agrees(act: Act, s: Sample): boolean {
  if (act === 'play') return s.play
  if (act === 'pause') return !s.play
  if (act && typeof act === 'object') return Math.abs(s.pos + (moves(s) ? s.age : 0) - act.seek) < AGREE
  return true
}

// What to do with the video: `seek` is where to jump (null for no jump), `rate` the speed, `nudging` for the next call.
export type Step = { seek: number | null; rate: number; nudging: boolean }
export function plan(want: { play: boolean; at: number }, mine: number, nudging: boolean): Step {
  const gap = want.at - mine, far = Math.abs(gap)
  if (!want.play) return { seek: far > NEAR ? want.at : null, rate: 1, nudging: false }
  if (far > FAR) return { seek: want.at, rate: 1, nudging: false }
  if (far <= (nudging ? STOP : NEAR)) return { seek: null, rate: 1, nudging: false }
  return { seek: null, rate: gap > 0 ? 1 + NUDGE : 1 - NUDGE, nudging: true }
}
