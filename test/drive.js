// Fake drives: what an iPhone lying in a car would report, at 60 readings a second.

export const G = 9.80665;

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 0..1 ramp between two times (s-curve). */
const ease = (t, a, b) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const bump = (t, at, len, size) =>
  t >= at && t < at + len ? size * Math.sin((Math.PI * (t - at)) / len) : 0;

/** A smooth pulse (sine squared): zero at both ends, `size` in the middle. */
const pulse = (t, at, len, size) => (t >= at && t < at + len ? size * Math.sin((Math.PI * (t - at)) / len) ** 2 : 0);

// Each drive gives car acceleration [forward, left, up] in m/s² at time t in seconds.
export const DRIVES = {
  parked: { secs: 4, noise: 0.05, at: () => [0, 0, 0] },
  cruising: { secs: 5, at: () => [0, 0, 0] },
  // 2 m/s² of braking, eased on over 1.5 s and feathered off before the car stops.
  smoothStop: { secs: 8, at: (t) => [-2 * (ease(t, 1.5, 3) - ease(t, 5, 6.5)), 0, 0] },
  // Same braking, never eased off: the car stops and the deceleration vanishes at once.
  lurchStop: { secs: 7, at: (t) => [-2 * (ease(t, 1.5, 3) - ease(t, 5, 5.1)), 0, 0] },
  // A quick tap on the brake: 2 m/s² at its peak, there and gone in 0.3 s.
  brakeTap: { secs: 5, at: (t) => [-pulse(t, 2, 0.3, 2), 0, 0] },
  brakeStab: { secs: 5, at: (t) => [-5 * (ease(t, 2, 2.3) - ease(t, 2.8, 3.2)), 0, 0] },
  // Hard braking held steady. Harsh in g, but the middle of it has no jerk.
  steadyHardBrake: { secs: 9, at: (t) => [-5 * (ease(t, 1.5, 4) - ease(t, 7.5, 9)), 0, 0] },
  pothole: {
    secs: 5,
    at: (t) => [
      bump(t, 2, 0.05, -4) + bump(t, 2.05, 0.05, 3),
      bump(t, 2.01, 0.05, 2),
      bump(t, 2, 0.06, -12) + bump(t, 2.06, 0.08, 15) + bump(t, 2.14, 0.3, -3),
    ],
  },
  easyTurn: { secs: 8, at: (t) => [0, 2 * (ease(t, 1.5, 3.2) - ease(t, 5, 6.7)), 0] },
  sharpTurn: { secs: 6, at: (t) => [0, 5 * (ease(t, 2, 2.6) - ease(t, 4, 4.6)), 0] },
};

function rotation(yaw, pitch, roll) {
  const [a, b, c] = [yaw, pitch, roll].map((d) => (d * Math.PI) / 180);
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [
    [ca * cb, ca * sb * sc - sa * cc, ca * sb * cc + sa * sc],
    [sa * cb, sa * sb * sc + ca * cc, sa * sb * cc - ca * sc],
    [-sb, cb * sc, cb * cc],
  ];
}
const turn = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

/** Readings as { t (ms), acc, accG }, signed the way Safari on iPhone signs them. */
export function readings(name, { yaw = 0, pitch = 0, roll = 0, seed = 1, hz = 60, noise } = {}) {
  const drive = DRIVES[name];
  const amp = noise ?? drive.noise ?? 0.4;
  const rand = random(seed);
  const m = rotation(yaw, pitch, roll);
  const phase = [0, 1, 2, 3, 4, 5].map(() => rand() * 2 * Math.PI);
  const out = [];
  for (let i = 0; i < drive.secs * hz; i++) {
    const t = i / hz;
    // Road and engine buzz, stronger up and down, plus sensor hiss.
    const buzz = [0, 1, 2].map(
      (k) =>
        (k === 2 ? 2 : 1) * amp *
          (0.6 * Math.sin(2 * Math.PI * (9 + k) * t + phase[k]) + 0.4 * Math.sin(2 * Math.PI * (14 + k) * t + phase[k + 3])) +
        0.1 * amp * (rand() - 0.5),
    );
    const car = drive.at(t).map((v, k) => v + buzz[k]);
    const acc = turn(m, car);
    const down = turn(m, [0, 0, -G]);
    out.push({ t: t * 1000, acc, accG: acc.map((v, k) => v + down[k]) });
  }
  return out;
}

/**
 * A file saved in record mode, as readings to play back: { t, acc, accG, jerk },
 * with the file's first lines in `about`. Rows the phone gave no acceleration for are left out.
 */
export function fromRecording(csv) {
  const about = {};
  const out = [];
  let names = null;
  for (const line of csv.split("\n")) {
    const note = line.match(/^# (.*?): (.*)$/);
    if (note) about[note[1]] = note[2];
    else if (!names) names = line.split(",");
    else if (line) {
      const cells = line.split(",").map((c) => (c === "" ? null : +c));
      const row = Object.fromEntries(names.map((n, i) => [n, cells[i]]));
      if (row.ax === null || row.gx === null) continue;
      out.push({ t: row.t_ms, acc: [row.ax, row.ay, row.az], accG: [row.gx, row.gy, row.gz], jerk: row.jerk });
    }
  }
  return { about, readings: out };
}
