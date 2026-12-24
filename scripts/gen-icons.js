// Draws the home screen icons: a red 3 in the page's own digits, on black.
// Run `node scripts/gen-icons.js` only if the look changes. The PNGs are checked in.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import chromiumBinary from "@sparticuz/chromium";
import { chromium } from "playwright-core";

const SITE = join(import.meta.dirname, "../site");
const font = (await readFile(join(SITE, "digits.woff2"))).toString("base64");
// The digit stays inside the middle 80%, the part a maskable icon always shows.
const html = `<style>
@font-face { font-family: Digits; src: url(data:font/woff2;base64,${font}); }
html, body { height: 100%; margin: 0; background: #000; }
svg { width: 100%; height: 100%; }
text { font: 62px Digits; text-anchor: middle; fill: #ff2618; }
</style><svg viewBox="0 0 100 100"><text x="50" y="74">3</text></svg>`;

const browser = await chromium.launch({
  executablePath: await chromiumBinary.executablePath(),
  args: chromiumBinary.args,
});
for (const [name, size] of [["pwa-192x192", 192], ["pwa-512x512", 512], ["apple-touch-icon", 180]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(SITE, `${name}.png`) });
  await page.close();
}
await browser.close();
