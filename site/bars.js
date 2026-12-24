// The strip of bars under the number: the worst jerk in each of the last 30 seconds.
// No DOM and no sensors here, so it can be tested on its own.
import { RED_AT } from "./physics.js";

/** How many bars, and how long each one covers. */
export const BARS = 30;
export const BAR_MS = 1000;

/**
 * A bar this high, in m/s³, fills the strip. Higher jerks are drawn the same.
 * The scale never changes, so a bar at RED_AT is always a quarter of the strip.
 */
export const FULL_AT = 4 * RED_AT;

export class Bars {
  constructor() {
    this.worst = new Map(); // which second -> the worst jerk in it
  }

  /**
   * Feed the meter's raw jerk with the clock time in ms. Use a clock that keeps
   * running while the phone is locked, so a pause shows as a gap and old bars
   * still slide off.
   */
  add(t, jerk) {
    if (!Number.isFinite(t) || !Number.isFinite(jerk)) return;
    const second = Math.floor(t / BAR_MS);
    if (!(jerk <= this.worst.get(second))) this.worst.set(second, jerk);
    for (const s of this.worst.keys()) if (s <= second - BARS || s > second) this.worst.delete(s);
  }

  /**
   * The bars at clock time `now`, oldest first. The last one is the second still
   * running. Each is null for a second with no readings, or { height, red }
   * with height from 0 to 1. Red uses the number's rule: rounded down, RED_AT or more.
   */
  at(now) {
    const newest = Math.floor(now / BAR_MS);
    return Array.from({ length: BARS }, (_, i) => {
      const jerk = this.worst.get(newest - BARS + 1 + i);
      if (jerk === undefined) return null;
      return { height: Math.min(1, jerk / FULL_AT), red: Math.floor(jerk) >= RED_AT };
    });
  }
}
