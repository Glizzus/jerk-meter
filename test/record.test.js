import { describe, expect, test } from "vitest";
import { JerkMeter } from "../site/physics.js";
import { COLUMNS, fileName, Recorder } from "../site/record.js";
import { fromRecording, readings } from "./drive.js";

/** Records a fake drive the way the page does. */
function recordDrive(name, about = { commit: "abc1234" }) {
  const meter = new JerkMeter();
  const recorder = new Recorder(about);
  for (const r of readings(name, { yaw: 37, pitch: 5 })) {
    const jerk = meter.add(r.t, r.acc, r.accG)?.jerk;
    recorder.add([r.t, r.t + 2, ...r.acc, ...r.accG, 1, 2, 3, jerk]);
  }
  return recorder;
}

describe("recorder", () => {
  test("the file starts with the commit and the other notes, then the column names", () => {
    const lines = new Recorder({ commit: "39c31f3", started: "2026-12-25T18:03:11.000Z" }).csv().split("\n");
    expect(lines).toEqual(["# commit: 39c31f3", "# started: 2026-12-25T18:03:11.000Z", COLUMNS.join(","), ""]);
  });

  test("a value the phone didn't give is an empty cell", () => {
    const recorder = new Recorder();
    recorder.add([16.5, 17.25, 0.1234567, null, undefined, 0, -9.80665, NaN, 1, 2, 3]);
    expect(recorder.csv().split("\n")[1]).toBe("16.5,17.25,0.123457,,,0,-9.80665,,1,2,3,");
  });

  test("keeps every reading of a long drive, in order", () => {
    const recorder = new Recorder();
    for (let i = 0; i < 9000; i++) recorder.add([i, i, i / 1000]);
    const rows = recorder.csv().trim().split("\n").slice(1);
    expect(recorder.count).toBe(9000);
    expect(rows.length).toBe(9000);
    expect(rows.every((row, i) => row.startsWith(`${i},${i},${i / 1000},`))).toBe(true);
  });

  test("the file name has the start time and the short commit", () => {
    expect(fileName(Date.UTC(2026, 11, 25, 18, 3, 11), "39c31f3a5b")).toBe("jerk-2026-12-25T18-03-11-39c31f3.csv");
    expect(fileName(0, "unknown")).toBe("jerk-1970-01-01T00-00-00-unknown.csv");
  });

  test("a saved drive plays back through the math to the same jerk", () => {
    const { about, readings: saved } = fromRecording(recordDrive("brakeStab").csv());
    expect(about.commit).toBe("abc1234");
    const meter = new JerkMeter();
    let compared = 0;
    for (const r of saved) {
      const jerk = meter.add(r.t, r.acc, r.accG)?.jerk;
      if (jerk === undefined) expect(r.jerk).toBeNull();
      else expect(jerk).toBeCloseTo(r.jerk, 2);
      compared += jerk !== undefined;
    }
    expect(compared).toBeGreaterThan(200);
  });
});
