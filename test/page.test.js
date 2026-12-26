// Opens the real page in a headless browser and plays fake drives into it in real time.
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import chromiumBinary from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DRIVES, fromRecording, readings } from "./drive.js";

const SITE = join(import.meta.dirname, "../site");
const SHOTS = join(import.meta.dirname, "../screenshots");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".woff2": "font/woff2" };
const COMMIT = (await readFile(join(SITE, "commit.js"), "utf8")).match(/COMMIT = "(.*)"/)[1];
const PORTRAIT = { width: 390, height: 664 };
const LANDSCAPE = { width: 750, height: 342 };
let server, browser, url;

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    const path = pathname === "/" ? "/index.html" : pathname;
    try {
      const body = await readFile(join(SITE, path));
      res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "text/plain" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({
    executablePath: await chromiumBinary.executablePath(),
    args: chromiumBinary.args,
  });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** Stands in for an iPhone: asks for motion access from a tap, then plays readings. */
function fakePhone({ answer, wakeLock, claude }) {
  window.asked = [];
  window.locks = 0;
  DeviceMotionEvent.requestPermission = async () => {
    window.asked.push(navigator.userActivation.isActive ? "tap" : "no tap");
    if (answer === "reject") throw new DOMException("blocked", "NotAllowedError");
    return answer;
  };
  Object.defineProperty(navigator, "wakeLock", {
    value: {
      request: async () => {
        if (!wakeLock) throw new DOMException("blocked", "NotAllowedError");
        window.locks++;
        return { released: false };
      },
    },
  });
  if (claude) {
    window.claudeAsked = 0;
    window.claude = {
      use: async (name) =>
        name === "permissions"
          ? { state: async () => claude, request: async () => void window.claudeAsked++ }
          : null,
    };
  }
  window.play = (rs) =>
    new Promise((done) => {
      window.seen = [];
      const t0 = performance.now();
      let i = 0;
      const timer = setInterval(() => {
        while (i < rs.length && performance.now() - t0 >= rs[i].t) {
          const [x, y, z] = rs[i].acc;
          const [gx, gy, gz] = rs[i].accG;
          i++;
          window.dispatchEvent(
            new DeviceMotionEvent("devicemotion", {
              acceleration: { x, y, z },
              accelerationIncludingGravity: { x: gx, y: gy, z: gz },
              rotationRate: { alpha: 1, beta: -2, gamma: 0.5 },
              interval: 1000 / 60,
            }),
          );
        }
        window.seen.push([document.body.innerText.trim(), document.documentElement.dataset.state]);
        if (i >= rs.length) {
          clearInterval(timer);
          done(window.seen);
        }
      }, 4);
    });
}

async function open(options = {}) {
  const page = await browser.newPage({ viewport: options.viewport ?? PORTRAIT, hasTouch: true });
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.addInitScript(fakePhone, { answer: "granted", wakeLock: true, ...options });
  await page.goto(url + (options.record ? "?record" : ""));
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const tap = (page) => page.touchscreen.tap(200, 200);
const state = (page) => page.evaluate(() => document.documentElement.dataset.state);
const color = (page) => page.evaluate(() => getComputedStyle(document.querySelector("text")).fill);

/** The bars on screen, oldest first: "gray", "red" or null for a gap. */
const strip = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#bars rect")].map((r) =>
      +r.getAttribute("height") ? (r.hasAttribute("data-red") ? "red" : "gray") : null,
    ),
  );
/** Where the digits and the strip of bars are, in screen pixels. */
const boxes = (page) =>
  page.evaluate(() => {
    const box = (el) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(el.getBoundingClientRect());
    return { digits: box(document.querySelector("#number")), bars: box(document.querySelector("#bars")) };
  });

/** Share of the width and height covered by lit pixels, in the part of the screen above `bottom`. */
async function coverage(page, bottom) {
  const png = (await page.screenshot({ clip: { x: 0, y: 0, width: page.viewportSize().width, height: bottom } })).toString("base64");
  return page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext("2d");
    c.drawImage(img, 0, 0);
    const px = c.getImageData(0, 0, img.width, img.height).data;
    let [x0, x1, y0, y1] = [1e9, -1, 1e9, -1];
    for (let i = 0; i < px.length; i += 4)
      if (px[i] > 40) {
        const [x, y] = [(i / 4) % img.width, Math.floor(i / 4 / img.width)];
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      }
    return { wide: (x1 - x0 + 1) / img.width, tall: (y1 - y0 + 1) / img.height };
  }, png);
}

describe.concurrent("fake drives through the real page", () => {
  const red = ["lurchStop", "brakeTap", "brakeStab", "sharpTurn", "steadyHardBrake"];
  test.each(Object.keys(DRIVES))("%s", { timeout: 30000 }, async (name) => {
    const page = await open();
    await tap(page);
    const seen = await page.evaluate((rs) => window.play(rs), readings(name, { yaw: 37, pitch: 4, roll: -3 }));
    const top = Math.max(...seen.map(([n]) => +n));
    const bars = await strip(page);
    console.log(`${name}: peak ${top}, ${seen.some(([, s]) => s === "red") ? "red" : "white"}, bars ${bars.map((b) => (b ? b[0] : ".")).join("")}`);
    expect(seen.some(([, s]) => s === "live")).toBe(true);
    expect(seen.some(([, s]) => s === "red")).toBe(red.includes(name));
    // The number and the bars never disagree about whether there was a jerk.
    expect(bars.includes("red")).toBe(red.includes(name));
    expect(bars.filter(Boolean).length).toBeGreaterThanOrEqual(DRIVES[name].secs - 2);
    expect(page.errors).toEqual([]);
    await page.close();
  });
});

describe("the screen", () => {
  test("shows one big number over a strip of bars, with no words and no overlap", { timeout: 30000 }, async () => {
    for (const [name, viewport] of Object.entries({ portrait: PORTRAIT, landscape: LANDSCAPE })) {
      const page = await open({ viewport });
      await tap(page);
      for (const [drive, secs, digits] of [["cruising", 3, 1], ["brakeStab", 2.6, 2]]) {
        await page.evaluate((rs) => window.play(rs), readings(drive).filter((r) => r.t < secs * 1000));
        const text = await page.evaluate(() => document.documentElement.innerText);
        expect(text.trim()).toMatch(new RegExp(`^\\d{${digits}}$`));
        const { digits: number, bars } = await boxes(page);
        expect(await page.evaluate(() => document.querySelectorAll("#bars rect").length)).toBe(30);
        // The bars sit along the bottom, inside the screen, and the digits end above them.
        expect(number.bottom).toBeLessThanOrEqual(bars.top);
        expect(bars.bottom).toBeLessThanOrEqual(viewport.height);
        expect([bars.left, bars.right]).toEqual([viewport.width * 0.025, viewport.width * 0.975]);
        // The number is by far the biggest thing: its part of the screen is over 3 times the strip's height...
        expect(bars.top / (bars.bottom - bars.top)).toBeGreaterThan(3);
        // ...and the digits fill that part in one direction.
        const { wide, tall } = await coverage(page, bars.top);
        console.log(`${name}, ${digits} digit: ${Math.round(wide * 100)}% wide, ${Math.round(tall * 100)}% tall of the part above the bars`);
        expect(Math.max(wide, tall)).toBeGreaterThan(0.9);
        expect(await color(page)).toBe(digits === 2 ? "rgb(255, 38, 24)" : "rgb(255, 255, 255)");
        await page.screenshot({ path: join(SHOTS, `${name}-${drive}.png`) });
        await page.waitForTimeout(400);
      }
      await page.close();
    }
  });

  test("the bars step once a second without sliding, and the newest one is live", { timeout: 30000 }, async () => {
    const page = await open();
    expect(await strip(page)).toEqual(Array(30).fill(null));
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#bars rect")).transitionDuration)).toBe("0s");
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await tap(page);
    // Start just after a whole second, so the stab at 2.0 to 3.2 s lands in known seconds.
    await page.waitForFunction(() => Date.now() % 1000 < 100);
    const stab = readings("brakeStab");
    const samples = await page.evaluate(async (rs) => {
      const read = () => [...document.querySelectorAll("#bars rect")].map((r) => [+r.getAttribute("height"), r.hasAttribute("data-red")]);
      const seen = [];
      const timer = setInterval(() => seen.push({ second: Math.floor(Date.now() / 1000), bars: read() }), 50);
      await window.play(rs);
      await new Promise((ok) => setTimeout(ok, 2500));
      clearInterval(timer);
      return seen;
    }, stab);
    const newestHeights = new Map();
    let steps = 0;
    for (const [i, now] of samples.entries()) {
      // The live bar grows within its second and never shrinks.
      const heights = newestHeights.get(now.second) ?? [];
      newestHeights.set(now.second, [...heights, now.bars.at(-1)[0]]);
      // Between two looks, the older bars are all where they were or all one place to the left.
      const before = samples[i - 1];
      if (!before || now.second > before.second + 1) continue;
      const settled = (s, from, to) => JSON.stringify(s.bars.slice(from, to));
      const stayed = settled(now, 0, -1) === settled(before, 0, -1);
      const stepped = settled(now, 0, -2) === settled(before, 1, -1);
      if (now.second === before.second) expect(stayed || stepped).toBe(true);
      else expect(stepped || (stayed && i + 1 < samples.length)).toBe(true);
      steps += stepped && !stayed;
    }
    // It stepped once for each second that passed, give or take the one in progress.
    const seconds = samples.at(-1).second - samples[0].second;
    expect(Math.abs(steps - seconds)).toBeLessThanOrEqual(1);
    for (const heights of newestHeights.values()) expect(heights).toEqual(heights.toSorted((a, b) => a - b));
    // After the drive ends the red bars are still there, further left, with gaps behind them.
    const end = samples.at(-1).bars;
    const reds = end.flatMap(([, isRed], i) => (isRed ? [i] : []));
    expect(reds.length).toBeGreaterThanOrEqual(1);
    expect(reds.at(-1)).toBeLessThan(27);
    expect(end.slice(-2).map(([height]) => height)).toEqual([0, 0]);
    await page.screenshot({ path: join(SHOTS, "portrait-after-a-stab.png") });
    await page.close();
  });

  test("is dim until the first tap, asks from that tap, and dims when readings stop", async () => {
    const page = await open();
    expect(await state(page)).toBe("off");
    expect(await page.evaluate(() => window.asked)).toEqual([]);
    await tap(page);
    expect(await page.evaluate(() => [window.asked, window.locks])).toEqual([["tap"], 1]);
    await page.evaluate((rs) => window.play(rs), readings("cruising").slice(0, 90));
    expect(await state(page)).toBe("live");
    await page.waitForTimeout(1700);
    expect(await state(page)).toBe("off");
    await page.close();
  });

  test.each(["denied", "reject"])("stays dim if motion access is refused (%s)", async (answer) => {
    const page = await open({ answer });
    await tap(page);
    await page.evaluate((rs) => window.play(rs), readings("brakeStab").slice(0, 90));
    expect(await state(page)).toBe("off");
    expect(page.errors).toEqual([]);
    await page.close();
  });

  test("on claude.ai, asks claude.ai first, and only until it's granted", async () => {
    for (const [claude, asked] of [["prompt", 1], ["granted", 0]]) {
      const page = await open({ claude });
      await tap(page);
      expect(await page.evaluate(() => window.claudeAsked)).toBe(asked);
      await page.close();
    }
  });

  test("a refused wake lock causes no error", async () => {
    const page = await open({ wakeLock: false });
    await page.evaluate(() => Object.defineProperty(navigator, "audioSession", { value: { type: "auto" } }));
    await tap(page);
    await page.waitForFunction(() => document.querySelector("video"));
    expect(await page.evaluate(() => navigator.audioSession.type)).toBe("ambient");
    expect(page.errors).toEqual([]);
    await page.close();
  });

  test("has no record dot unless the address ends in ?record", async () => {
    const page = await open();
    await tap(page);
    await page.evaluate((rs) => window.play(rs), readings("cruising").slice(0, 60));
    expect(await page.locator("#rec").count()).toBe(0);
    await page.close();
  });
});

describe("record mode", () => {
  const drive = readings("brakeStab", { yaw: 37 });

  test("the dot saves every reading as a file that names the commit", { timeout: 30000 }, async () => {
    const page = await open({ record: true });
    const dot = page.locator("#rec");
    expect(await dot.getAttribute("data-on")).toBeNull();
    // Nothing to save yet, so a tap on the dot saves nothing.
    await dot.tap();
    await tap(page);
    const seen = await page.evaluate((rs) => window.play(rs), drive);
    expect(seen.some(([text, s]) => s === "red" && /^\d+$/.test(text))).toBe(true);
    expect(await dot.getAttribute("data-on")).toBe("");

    const [download] = await Promise.all([page.waitForEvent("download"), dot.tap()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^jerk-\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-${COMMIT.slice(0, 7)}\\.csv$`));
    const csv = await readFile(await download.path(), "utf8");
    const { about, readings: saved } = fromRecording(csv);
    expect(about.commit).toBe(COMMIT);
    expect(Math.abs(Date.parse(about.started) - Date.now())).toBeLessThan(60000);
    expect(JSON.parse(about.settings).windowMs).toBe(200);
    expect(csv).toContain(",1,-2,0.5,");
    // Every reading is there, as the phone gave it.
    expect(saved.length).toBe(drive.length);
    for (const [i, r] of saved.entries())
      for (const k of [0, 1, 2]) {
        expect(r.acc[k]).toBeCloseTo(drive[i].acc[k], 5);
        expect(r.accG[k]).toBeCloseTo(drive[i].accG[k], 5);
      }
    // The jerk column is what the screen showed: the stab is in it.
    expect(Math.max(...saved.map((r) => r.jerk ?? 0))).toBeGreaterThan(4);

    // Saving drops nothing: a second save after more driving has the first drive and the new readings.
    await page.evaluate((rs) => window.play(rs), readings("cruising").slice(0, 60));
    const [again] = await Promise.all([page.waitForEvent("download"), dot.tap()]);
    expect(fromRecording(await readFile(await again.path(), "utf8")).readings.length).toBe(drive.length + 60);
    expect(page.errors).toEqual([]);
    await page.close();
  });

  test("on an iPhone the file goes to the share sheet, and closing the sheet is no error", async () => {
    const page = await open({ record: true });
    await page.evaluate(() => {
      window.shared = [];
      navigator.canShare = (data) => data.files?.length === 1;
      navigator.share = async ({ files }) => {
        window.shared.push([files[0].name, files[0].type, await files[0].text()]);
        if (window.shared.length === 2) throw new DOMException("closed", "AbortError");
      };
    });
    await tap(page);
    await page.evaluate((rs) => window.play(rs), drive.slice(0, 90));
    let downloads = 0;
    page.on("download", () => downloads++);
    await page.locator("#rec").tap();
    await page.locator("#rec").tap();
    await page.waitForFunction(() => window.shared.length === 2);
    const [name, type, text] = await page.evaluate(() => window.shared[0]);
    expect(name).toContain(COMMIT.slice(0, 7));
    expect(type).toBe("text/csv");
    expect(fromRecording(text).readings.length).toBe(90);
    await page.waitForTimeout(300);
    expect(downloads).toBe(0);
    expect(page.errors).toEqual([]);
    await page.close();
  });
});
