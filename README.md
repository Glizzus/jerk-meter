# Jerk meter

One huge number for an iPhone lying flat in the car, over a strip of bars. The number shows how jerky the driving is right now and turns red when it's rough. The bars show the last 30 seconds, so a glance tells you whether you jerked recently.

- **Start:** open the page in Safari and tap the number. It's dim gray until readings arrive, then white.
- **The number:** jerk in m/s³, rounded down. Jerk is how fast acceleration changes, so holding the brake steadily reads 0 or 1, the same as cruising, and the lurch as it grabs or lets go reads high.
- **Red:** 4 and up. Change `RED_AT` at the top of `site/physics.js`.
- **The bars:** one per second, newest on the right, each as tall as the worst jerk in that second. A bar at 4 or more is red and stays red until it drops off the left. Once a second the strip jumps one step left, with no sliding. Only the newest bar moves in between: it grows the moment you jerk.
- **Bar height:** the scale is fixed, and a jerk of 16 or more fills the strip. That's `FULL_AT` in `site/bars.js`, four times `RED_AT`, so a bar at the red line is a quarter of the strip.
- **Gaps:** a second with no readings has no bar. After the screen was locked or another app was open, that time is a gap, and bars older than 30 seconds are gone.

The phone can point any way and sit a little tilted. Up-and-down motion is ignored. Kicks shorter than about 70 ms are dropped, jerk is the slope of acceleration over 0.2 seconds, short enough that a quick tap on the brake shows, and a peak stays up for one second before it fades.

## Recording a drive

Open the page with `?record` on the end: `jerk.glizzus.net/?record`. A small ring appears in the top right corner. Tap the number to start as usual, and the ring turns into a red dot: every reading is now being kept.

- **Save:** tap the dot. On the iPhone the share sheet opens, where Save to Files or AirDrop takes the file. Elsewhere it downloads.
- **What's in it:** the first lines start with `#` and say which commit of the page made the recording, when it started, and the settings in `site/physics.js`. Then one row per reading: its time, when the page got to it, both accelerations, the rotation rate, and the jerk the meter worked out.
- **The name:** `jerk-2026-12-25T18-03-11-39c31f3.csv`, the start time (UTC) and the commit.
- **Nothing is dropped when you save.** Saving again gives the whole drive so far. Reloading the page starts over, and so does iOS closing the tab, so save before leaving the page for long. An hour is about 20 MB.
- **Playing it back:** `fromRecording` in `test/drive.js` turns a saved file into readings for `JerkMeter`.

Without `?record` nothing is kept and the dot isn't there. The home screen app always opens without it, so record from Safari.

The commit is `unknown` on this computer. Cloudflare writes the real one into `site/commit.js` with `scripts/stamp-commit` each time it builds.

## Files

- `site/physics.js`: the math
- `site/bars.js`: the worst jerk in each of the last 30 seconds
- `site/app.js`: the sensor, the tap, the number and the bars
- `site/record.js`: record mode's file
- `site/commit.js`: which commit the page was built from
- `site/keepawake.js`: keeps the screen on
- `site/sw.js`: the saved copy for opening with no signal
- `test/drive.js`: fake drives

## Tests

`npm ci && npm test` runs the math tests, then plays the fake drives into the real page in headless Chromium. It writes pictures of the page to `screenshots/`.

## Hosting

`site/` is plain files. The only build step is `scripts/stamp-commit`, which record mode's files need to name their commit. Any HTTPS host works. iPhones give motion readings only over HTTPS.

It's set up the way sleep-bank is: a Cloudflare Pages project that deploys the GitHub repo's `main` branch, at `jerk.glizzus.net`. `tofu/main.tf` declares the project, the domain and its DNS record, and `wrangler.jsonc` points at `site/`. To apply it:

1. Cloudflare's GitHub app must be able to see this repo. If it's limited to selected repos: on GitHub, Settings > Applications > Cloudflare Workers and Pages > Configure, then add `jerk-meter` under Repository access.
2. Run `scripts/tofu plan`, then `scripts/tofu apply`.

`scripts/tofu` gets the Cloudflare key through 1Password's Windows CLI (`op://personal/cloudflare/credential`). That key can only make tokens, and it stays in the script's memory. Each run makes its own token, which can edit Pages and glizzus.net's DNS and nothing else, hands only that one to OpenTofu, and deletes it when the run ends. To find the zone it first makes a read-only token that lives a few seconds. No key is in a file, the state or a saved plan. State is a local file in `tofu/`, git-ignored.

The page is a home screen app: `site/manifest.webmanifest`, the icons, and `site/sw.js`, which keeps a copy so it opens with no signal. On the iPhone, open it in Safari and use Share > Add to Home Screen. `node scripts/gen-icons.js` redraws the icons.

`./dev.sh` serves it at http://127.0.0.1:5174 on this computer.

The digits are a subset of [Anton](https://github.com/googlefonts/AntonFont), under the SIL Open Font License 1.1.
