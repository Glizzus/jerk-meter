// Wires the motion sensor to the number on screen. The math is in physics.js.
import { JerkMeter } from "./physics.js";
import { keepAwake } from "./keepawake.js";

const root = document.documentElement;
const number = document.querySelector("text");
const svg = document.querySelector("svg");
const meter = new JerkMeter();
let listening = false;
let lastReading = -Infinity;

// The number is dim until readings arrive, and goes dim again if they stop.
function show(text, state) {
  if (number.textContent !== text) {
    number.textContent = text;
    fit();
  }
  if (root.dataset.state !== state) root.dataset.state = state;
}

// Crop the picture to the digits, so they fill the screen in either direction.
const pen = document.createElement("canvas").getContext("2d");
function fit() {
  pen.font = "100px Digits";
  pen.textAlign = "center";
  const box = pen.measureText(number.textContent);
  const [left, top] = [box.actualBoundingBoxLeft, box.actualBoundingBoxAscent];
  svg.setAttribute("viewBox", `${-left} ${-top} ${left + box.actualBoundingBoxRight} ${top + box.actualBoundingBoxDescent}`);
}

function onMotion(e) {
  const a = e.acceleration;
  const g = e.accelerationIncludingGravity;
  if (a?.x == null || g?.x == null) return;
  lastReading = performance.now();
  const r = meter.add(e.timeStamp, [a.x, a.y, a.z], [g.x, g.y, g.z]);
  if (r) show(String(r.shown), r.red ? "red" : "live");
}

setInterval(() => {
  if (performance.now() - lastReading > 1000) show("0", "off");
}, 500);

// On claude.ai the page must also ask claude.ai for motion access. Elsewhere this stays null.
let permissions = null;
let motionState = null;
const claudeAsk = window.claude?.use?.("permissions").then(async (p) => {
  permissions = p;
  motionState = await p?.state?.("motion");
});
claudeAsk?.catch(() => {});

async function askClaude() {
  if (!permissions || motionState === "granted" || motionState === "unavailable") return;
  // Allowing reloads the page, and the next tap starts the meter.
  await permissions.request(["motion"]);
  motionState = await permissions.state?.("motion");
}

async function start() {
  if (motionState !== null && motionState !== "granted") await askClaude();
  // iPhones want this asked from a tap. Android and desktop browsers don't have it.
  const ask = window.DeviceMotionEvent?.requestPermission;
  if (ask && (await ask.call(DeviceMotionEvent)) !== "granted") return;
  if (!listening) window.addEventListener("devicemotion", onMotion);
  listening = true;
}

document.addEventListener("click", () => {
  if (performance.now() - lastReading > 1000) start().catch((e) => console.warn("No motion access:", e));
  keepAwake();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && listening) keepAwake();
});

document.fonts.load("100px Digits", "0").then(fit, fit);
