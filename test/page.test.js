// Opens the real page in a headless browser and plays fake drives into it in real time.
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import chromiumBinary from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DRIVES, readings } from "./drive.js";

const SITE = join(import.meta.dirname, "../site");
const SHOTS = join(import.meta.dirname, "../screenshots");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".woff2": "font/woff2" };
const PORTRAIT = { width: 390, height: 664 };
const LANDSCAPE = { width: 750, height: 342 };
let server, browser, url;

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  server = createServer(async (req, res) => {
    const path = req.url === "/" ? "/index.html" : req.url;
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
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const tap = (page) => page.touchscreen.tap(200, 200);
const state = (page) => page.evaluate(() => document.documentElement.dataset.state);
const color = (page) => page.evaluate(() => getComputedStyle(document.querySelector("text")).fill);

/** Share of the screen's width and height covered by lit pixels. */
async function coverage(page) {
  const png = (await page.screenshot()).toString("base64");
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
  const red = ["lurchStop", "brakeStab", "sharpTurn", "steadyHardBrake"];
  test.each(Object.keys(DRIVES))("%s", { timeout: 30000 }, async (name) => {
    const page = await open();
    await tap(page);
    const seen = await page.evaluate((rs) => window.play(rs), readings(name, { yaw: 37, pitch: 4, roll: -3 }));
    const top = Math.max(...seen.map(([n]) => +n));
    console.log(`${name}: peak ${top}, ${seen.some(([, s]) => s === "red") ? "red" : "white"}`);
    expect(seen.some(([, s]) => s === "live")).toBe(true);
    expect(seen.some(([, s]) => s === "red")).toBe(red.includes(name));
    expect(page.errors).toEqual([]);
    await page.close();
  });
});

describe("the screen", () => {
  test("shows one number and nothing else, filling the screen", { timeout: 30000 }, async () => {
    for (const [name, viewport] of Object.entries({ portrait: PORTRAIT, landscape: LANDSCAPE })) {
      const page = await open({ viewport });
      await tap(page);
      for (const [drive, secs, digits] of [["cruising", 3, 1], ["brakeStab", 2.6, 2]]) {
        await page.evaluate((rs) => window.play(rs), readings(drive).filter((r) => r.t < secs * 1000));
        const text = await page.evaluate(() => document.documentElement.innerText);
        expect(text.trim()).toMatch(new RegExp(`^\\d{${digits}}$`));
        const { wide, tall } = await coverage(page);
        console.log(`${name}, ${digits} digit: ${Math.round(wide * 100)}% wide, ${Math.round(tall * 100)}% tall`);
        expect(Math.max(wide, tall)).toBeGreaterThan(0.9);
        expect(await color(page)).toBe(digits === 2 ? "rgb(255, 38, 24)" : "rgb(255, 255, 255)");
        await page.screenshot({ path: join(SHOTS, `${name}-${drive}.png`) });
        await page.waitForTimeout(400);
      }
      await page.close();
    }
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
});
