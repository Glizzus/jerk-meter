import { describe, expect, test } from "vitest";
import { BAR_MS, BARS, Bars, FULL_AT } from "../site/bars.js";
import { JerkMeter, RED_AT } from "../site/physics.js";
import { readings } from "./drive.js";

/** Plays a fake drive through the meter into the bars, starting at clock time `start` ms. */
function drive(name, start = 0, bars = new Bars()) {
  const meter = new JerkMeter();
  let end = start;
  for (const r of readings(name)) {
    const out = meter.add(r.t, r.acc, r.accG);
    end = start + r.t;
    if (out) bars.add(end, out.jerk);
  }
  return { bars, end };
}
const red = (list) => list.flatMap((bar, i) => (bar?.red ? [i] : []));

describe("bars", () => {
  test("there are 30, one per second, oldest first", () => {
    const bars = new Bars();
    bars.add(5_200, 1);
    bars.add(7_900, 2);
    const list = bars.at(7_950);
    expect(list).toHaveLength(BARS);
    expect([BARS, BAR_MS]).toEqual([30, 1000]);
    expect(list.at(-1).height).toBeCloseTo(2 / FULL_AT);
    expect(list.at(-3).height).toBeCloseTo(1 / FULL_AT);
  });

  test("the strip jumps one whole step when the clock passes a second, and not before", () => {
    const bars = new Bars();
    bars.add(10_500, 6);
    const spot = (now) => bars.at(now).findIndex(Boolean);
    expect([spot(10_500), spot(10_999)]).toEqual([29, 29]);
    expect([spot(11_000), spot(11_999)]).toEqual([28, 28]);
    expect(spot(12_000)).toBe(27);
  });

  test("the newest bar grows at once and never shrinks within its second", () => {
    const bars = new Bars();
    const newest = (t, jerk) => (bars.add(t, jerk), bars.at(t).at(-1).height);
    expect(newest(20_100, 1)).toBeCloseTo(1 / FULL_AT);
    expect(newest(20_300, 6)).toBeCloseTo(6 / FULL_AT);
    expect(newest(20_600, 0.5)).toBeCloseTo(6 / FULL_AT);
    expect(bars.at(21_000).at(-2).height).toBeCloseTo(6 / FULL_AT);
  });

  test("red follows the number's rule, and the height scale is fixed and capped", () => {
    const bars = new Bars();
    const samples = [0, RED_AT - 0.01, RED_AT, RED_AT + 0.5, FULL_AT, 50];
    samples.forEach((jerk, i) => bars.add(i * 1000, jerk));
    const list = bars.at(5_000).slice(-samples.length);
    expect(list.map((bar) => bar.red)).toEqual(samples.map((jerk) => Math.floor(jerk) >= RED_AT));
    expect(list.map((bar) => bar.height)).toEqual([0, (RED_AT - 0.01) / FULL_AT, RED_AT / FULL_AT, (RED_AT + 0.5) / FULL_AT, 1, 1]);
    expect(RED_AT / FULL_AT).toBeGreaterThanOrEqual(0.2); // a bar at the red line is easy to see
  });

  test("seconds with no readings are gaps, not zeros", () => {
    const bars = new Bars();
    bars.add(1_000, 0);
    bars.add(4_000, 0);
    expect(bars.at(4_500).slice(-4)).toEqual([{ height: 0, red: false }, null, null, { height: 0, red: false }]);
    bars.add(5_000, NaN);
    expect(bars.at(5_500).at(-1)).toBeNull();
  });

  test("after a pause the old bars have moved on or gone, and never pass as recent", () => {
    const { bars, end } = drive("brakeStab", 100_000);
    const before = red(bars.at(end));
    const after10 = red(bars.at(end + 10_000));
    expect(after10).toEqual(before.map((i) => i - 10));
    expect(bars.at(end + 10_000).slice(-10)).toEqual(Array(10).fill(null));
    expect(bars.at(end + 60_000).every((bar) => bar === null)).toBe(true);
    bars.add(end + 60_000, 0.2);
    expect(bars.at(end + 60_000).filter(Boolean)).toHaveLength(1);
  });
});

describe("bars from fake drives", () => {
  // The clock starts partway through a second, as it would on a real drive.
  test.each([0, 250, 500, 750])("a brake stab gives one short red cluster, clock offset %d ms", (offset) => {
    const { bars, end } = drive("brakeStab", 50_000 + offset);
    const stab = red(bars.at(end));
    expect(stab.length).toBeGreaterThanOrEqual(1);
    expect(stab.length).toBeLessThanOrEqual(3);
    expect(stab.at(-1) - stab[0]).toBe(stab.length - 1); // side by side
  });

  test("the red cluster stays red until it drops off the left", () => {
    const { bars, end } = drive("brakeStab", 50_000);
    const first = red(bars.at(end))[0];
    for (let later = 0; later <= first; later++)
      expect(red(bars.at(end + later * 1000))[0]).toBe(first - later);
    const last = red(bars.at(end)).at(-1);
    expect(red(bars.at(end + (last + 1) * 1000))).toEqual([]);
  });

  test.each(["smoothStop", "cruising", "easyTurn", "pothole"])("%s gives no red bar", (name) => {
    const { bars, end } = drive(name, 50_000);
    const list = bars.at(end);
    expect(red(list)).toEqual([]);
    expect(list.filter(Boolean).length).toBeGreaterThan(3);
  });

  test("holding the brake hard shows red only where it starts and ends", () => {
    const { bars, end } = drive("steadyHardBrake", 50_000);
    const list = bars.at(end).slice(-9); // the drive is 9 s long
    expect(list.slice(5, 7).every((bar) => bar && !bar.red && bar.height < 0.1)).toBe(true);
  });
});
