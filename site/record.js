// Record mode: keeps every raw sensor reading so a real drive can be saved as a file
// and played back through the math later. No DOM and no sensors here.

/**
 * One row per reading. Times are in ms on the page's clock: t_ms is the reading's own
 * time stamp and seen_ms is when the page got to it, so a stalled page shows as a gap
 * between the two. Accelerations are m/s², rotation is degrees a second, and jerk is
 * what the meter made of the reading, in m/s³. A value the phone didn't give is empty.
 */
export const COLUMNS = ["t_ms", "seen_ms", "ax", "ay", "az", "gx", "gy", "gz", "alpha", "beta", "gamma", "jerk"];
// Times are written in full: the math compares them with its window, so a rounded
// time could play back differently. The rest is rounded well below the sensor's noise.
const DIGITS = [null, null, 6, 6, 6, 6, 6, 6, 4, 4, 4, 4];
const WIDTH = COLUMNS.length;
const CHUNK_ROWS = 3600; // a minute at 60 readings a second

export class Recorder {
  /** `about` goes in the file's first lines, one "# name: value" each. Put the commit there. */
  constructor(about = {}) {
    this.about = about;
    // Fixed blocks of numbers, so a long drive doesn't make the page pause to tidy memory.
    this.chunks = [];
    this.count = 0;
  }

  /** One reading, in COLUMNS order. null, undefined and NaN are all "not given". */
  add(row) {
    const at = this.count % CHUNK_ROWS;
    if (at === 0) this.chunks.push(new Float64Array(CHUNK_ROWS * WIDTH));
    const chunk = this.chunks.at(-1);
    for (let i = 0; i < WIDTH; i++) chunk[at * WIDTH + i] = row[i] ?? NaN;
    this.count++;
  }

  /** The file as pieces of text: the first lines, then a piece per minute. */
  parts() {
    const head = Object.entries(this.about).map(([name, value]) => `# ${name}: ${value}\n`);
    const parts = [head.join("") + COLUMNS.join(",") + "\n"];
    for (const [c, chunk] of this.chunks.entries()) {
      const rows = Math.min(CHUNK_ROWS, this.count - c * CHUNK_ROWS);
      let text = "";
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < WIDTH; i++) {
          const v = chunk[r * WIDTH + i];
          text += (i ? "," : "") + (!Number.isFinite(v) ? "" : DIGITS[i] === null ? v : +v.toFixed(DIGITS[i]));
        }
        text += "\n";
      }
      parts.push(text);
    }
    return parts;
  }

  csv() {
    return this.parts().join("");
  }
}

/** A file name with the time the recording started and the commit, safe on any disk. */
export function fileName(startedMs, commit) {
  const when = new Date(startedMs).toISOString().slice(0, 19).replaceAll(":", "-");
  return `jerk-${when}-${String(commit).slice(0, 7)}.csv`;
}
