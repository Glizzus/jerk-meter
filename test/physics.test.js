import { describe, expect, test } from "vitest";
import { horizontal, JerkMeter, RED_AT, slope } from "../site/physics.js";
import { DRIVES, G, readings } from "./drive.js";

const POSES = [
  { yaw: 0, seed: 1 },
  { yaw: 37, pitch: 5, roll: -4, seed: 2 },
  { yaw: 90, seed: 3 },
  { yaw: 200, pitch: -10, roll: 8, seed: 4 },
  { yaw: 300, pitch: 25, roll: 15, seed: 5 },
];

/** Every output with its time in seconds. */
function run(name, pose) {
  const meter = new JerkMeter();
  return readings(name, pose)
    .map((r) => ({ s: r.t / 1000, ...meter.add(r.t, r.acc, r.accG) }))
    .filter((r) => r.jerk !== undefined);
}
const peak = (rs) => Math.max(...rs.map((r) => r.jerk));

describe("pieces", () => {
  test("up-and-down motion is removed, level or tilted", () => {
    expect(horizontal([1, 2, 7], [1, 2, 7 - G]).map((v) => +v.toFixed(9))).toEqual([1, 2, 0]);
    const up = [0.6, 0, 0.8];
    const h = horizontal(up.map((v) => 3 * v), up.map((v) => (3 - G) * v));
    expect(Math.hypot(...h)).toBeCloseTo(0);
  });

  test("the sign convention of the phone makes no difference", () => {
    const a = horizontal([1, 2, 7], [1, 2, 7 - G]);
    const b = horizontal([-1, -2, -7], [-1, -2, -7 + G]);
    expect(Math.hypot(...a)).toBeCloseTo(Math.hypot(...b));
  });

  test("slope matches a known ramp, even with uneven timing", () => {
    const ts = [0, 16, 35, 50, 90, 100, 140];
    expect(slope(ts.map((t) => ({ t, v: [0.003 * t, 0.004 * t, 7] })))).toBeCloseTo(5);
  });
});

describe("meter", () => {
  test("reads a 4 m/s³ ramp as 4", () => {
    const meter = new JerkMeter();
    let r;
    for (let t = 0; t <= 1000; t += 1000 / 60) r = meter.add(t, [0.0041 * t, 0, 0], [0.0041 * t, 0, -G]);
    expect(r.jerk).toBeCloseTo(4.1);
    expect(r).toMatchObject({ shown: 4, red: true });
  });

  test("turns red exactly when the number on screen reaches the limit", () => {
    for (const name of Object.keys(DRIVES))
      for (const r of run(name, POSES[1])) expect(r.red).toBe(r.shown >= RED_AT);
  });

  test("starts over after a gap and ignores bad readings", () => {
    const meter = new JerkMeter();
    const g = [0, 0, -G];
    for (let t = 0; t < 1000; t += 16) meter.add(t, [0, 0, 0], g);
    expect(meter.add(1000, [NaN, 0, 0], g)).toBeNull();
    expect(meter.add(900, [0, 0, 0], g)).toBeNull();
    expect(meter.add(5000, [9, 0, 0], [9, 0, -G])).toBeNull();
  });

  test("a peak stays up for a second, then fades", () => {
    const rs = run("brakeStab", POSES[0]);
    const top = rs.reduce((a, b) => (b.jerk > a.jerk ? b : a));
    const at = (s) => rs.findLast((r) => r.s <= top.s + s).shown;
    expect(at(0.9)).toBe(Math.floor(top.jerk));
    expect(rs.at(-1).shown).toBeLessThan(top.shown);
  });
});

describe.each(POSES)("fake drives, phone at $yaw° / $pitch° / $roll°", (pose) => {
  test.each(["parked", "cruising", "smoothStop", "easyTurn", "pothole"])("%s stays white", (name) => {
    expect(peak(run(name, pose))).toBeLessThan(RED_AT);
  });
  test.each(["lurchStop", "brakeTap", "brakeStab", "sharpTurn"])("%s goes red", (name) => {
    expect(peak(run(name, pose))).toBeGreaterThan(RED_AT);
  });
  test("holding the brake hard and steady reads no more than cruising", () => {
    // With the short window, road buzz alone reads up to about 1.4, braking or not.
    const held = run("steadyHardBrake", pose).filter((r) => r.s > 4.8 && r.s < 7.4);
    expect(peak(held)).toBeLessThan(2);
    expect(peak(held)).toBeLessThan(peak(run("cruising", pose)) + 0.5);
  });
});
