// The jerk math. No DOM and no sensors here, so it can be tested on its own.
//
// Jerk is how fast acceleration changes. Holding the brake steadily is smooth.
// The lurch when the braking starts or lets go is not.

/** The number turns red here, in m/s³. This is the one to change after a real drive. */
export const RED_AT = 4;

export const DEFAULTS = {
  redAt: RED_AT,
  medianSamples: 9, // throws out kicks shorter than about 70 ms at 60 Hz (potholes)
  windowMs: 200, // jerk is the slope of acceleration over this long; short, so a quick jab shows
  maxGapMs: 250, // a longer pause between readings starts over
  holdMs: 1000, // a peak stays up this long, so a glance catches it
  fadeMs: 600, // then falls away with this time constant
};

/** Acceleration with the up-and-down part removed, whichever way the phone points. */
export function horizontal(acc, accWithGravity) {
  const g = [0, 1, 2].map((i) => accWithGravity[i] - acc[i]);
  const g2 = g[0] ** 2 + g[1] ** 2 + g[2] ** 2;
  if (g2 < 1) return null; // no usable gravity reading
  const k = (acc[0] * g[0] + acc[1] * g[1] + acc[2] * g[2]) / g2;
  return acc.map((v, i) => v - k * g[i]);
}

const median = (xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];

/** Least-squares slope of each axis over the points, per second. Returns its length. */
export function slope(points) {
  const n = points.length;
  const t0 = points.reduce((s, p) => s + p.t, 0) / n;
  let tt = 0;
  const at = [0, 0, 0];
  for (const { t, v } of points) {
    const dt = (t - t0) / 1000;
    tt += dt * dt;
    for (let i = 0; i < 3; i++) at[i] += dt * v[i];
  }
  return tt ? Math.hypot(...at) / tt : 0;
}

export class JerkMeter {
  constructor(options = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.reset();
  }

  reset() {
    this.raw = [];
    this.points = [];
    this.peak = 0;
    this.peakAt = -Infinity;
    this.last = null;
  }

  /**
   * Feed one sensor reading: time in ms, both accelerations in m/s² as [x, y, z].
   * Returns { jerk, shown, red }, with jerk in m/s³ and shown the whole number on screen.
   * shown is rounded down, so the number on screen reaches redAt exactly when it goes red.
   * Returns null until there is enough data to say anything.
   */
  add(t, acc, accWithGravity) {
    const { medianSamples, windowMs, maxGapMs, holdMs, fadeMs, redAt } = this.o;
    if (![t, ...acc, ...accWithGravity].every(Number.isFinite)) return null;
    if (this.last !== null && t <= this.last) return null;
    if (this.last !== null && t - this.last > maxGapMs) this.reset();
    const h = horizontal(acc, accWithGravity);
    if (!h) return null;
    this.last = t;

    this.raw.push(h);
    if (this.raw.length > medianSamples) this.raw.shift();
    if (this.raw.length < medianSamples) return null;
    this.points.push({ t, v: [0, 1, 2].map((i) => median(this.raw.map((r) => r[i]))) });
    while (t - this.points[0].t > windowMs) this.points.shift();
    if (t - this.points[0].t < windowMs * 0.8) return null;

    const jerk = slope(this.points);
    const held = this.peak * Math.exp(-Math.max(0, t - this.peakAt - holdMs) / fadeMs);
    if (jerk >= held) {
      this.peak = jerk;
      this.peakAt = t;
    }
    const shown = Math.min(99, Math.floor(Math.max(jerk, held)));
    return { jerk, shown, red: shown >= redAt };
  }
}
