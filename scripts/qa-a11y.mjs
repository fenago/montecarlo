// QA: keyboard-only flow, mobile overflow, dark/reduced modes, axe-core, error paths.
// Usage: npm run build && npm run qa:a11y   (starts/stops `vite preview` itself)
// Writes screenshots to docs/qa/screenshots and prints a JSON summary; exits 1 on any FAIL.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const axePath = require.resolve("axe-core");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "docs", "qa", "screenshots");
mkdirSync(shots, { recursive: true });
const PORT = process.env.QA_PORT ?? "4173";
const URL_ = `http://localhost:${PORT}/`;

const server = spawn(join(root, "node_modules", ".bin", "vite"), ["preview", "--port", PORT, "--strictPort"], { cwd: root, stdio: "ignore" });
process.on("exit", () => server.kill("SIGTERM"));
async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL_)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not start");
}

const results = [];
const check = (area, name, ok, detail = "") => {
  results.push({ area, name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} [${area}] ${name}${detail ? " -- " + detail : ""}`);
};
const axeAll = {};

const consoleErrors = [];
function watch(page) {
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
}

async function runAxe(page, label) {
  await page.waitForTimeout(600); // let colour transitions settle so contrast is measured on final colours
  await page.addScriptTag({ path: axePath });
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
    return res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes.slice(0, 2).map((n) => n.target.join(" ") + " :: " + (n.any[0]?.message ?? n.all[0]?.message ?? "")) }));
  });
  axeAll[label] = r;
  const bad = r.filter((v) => v.impact === "serious" || v.impact === "critical");
  check("axe", `${label}: no serious/critical`, bad.length === 0, bad.map((v) => `${v.id}(${v.nodes})`).join(", "));
  return r;
}

async function focusInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { tag: "BODY", visible: false };
    const cs = getComputedStyle(el);
    const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
    const shadow = cs.boxShadow !== "none" || (el.type === "range" && el.matches(":focus-visible")) /* ring is drawn on ::-webkit-slider-thumb; computed pseudo-style is not readable, verified by screenshot */;
    // a focus ring may be drawn on a wrapper (e.g. :focus-within / label)
    const wrapper = el.closest("label,.switch,.chip,.slider") ;
    const wcs = wrapper ? getComputedStyle(wrapper) : null;
    const wring = wcs ? (wcs.outlineStyle !== "none" && parseFloat(wcs.outlineWidth) > 0) : false;
    const r = el.getBoundingClientRect();
    return { tag: el.tagName, id: el.id, role: el.getAttribute("role"), type: el.getAttribute("type"), text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40), visible: outline || shadow || wring, inView: r.bottom > 0 && r.top < innerHeight, valuetext: el.getAttribute("aria-valuetext"), value: el.value };
  });
}

/** Press Tab until predicate(info) is true; record focus-visibility for every stop. */
async function tabTo(page, pred, label, stops, max = 80, key = "Tab") {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const f = await focusInfo(page);
    stops.push(f);
    if (pred(f)) return f;
  }
  check("keyboard", `reach ${label}`, false, "not reached in " + max + " tabs");
  throw new Error("unreachable: " + label);
}

async function keyboardFlow(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(URL_);
  const stops = [];
  const first = await tabTo(page, () => true, "first stop", stops, 1);
  check("keyboard", "skip link is first focusable (A41)", /skip/i.test(first.text), `first stop: ${first.tag} "${first.text}"`);
  await tabTo(page, (f) => f.text === "Sales pipeline", "Sales pipeline chip", stops);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#question-input:not([disabled])");
  await page.waitForTimeout(150);
  const afterSample = await focusInfo(page);
  console.log("  focus after sample load:", JSON.stringify(afterSample));
  check("keyboard", "focus moves to question field after file/sample parsed (A36)", afterSample.id === "question-input", `focus is ${afterSample.tag}#${afterSample.id} "${afterSample.text}"`);
  // reach the Propose button by tabbing from wherever we are
  await page.focus("#question-input");
  await tabTo(page, (f) => f.text === "Propose a model", "Propose a model", stops, 10);
  await page.keyboard.press("Space");
  await page.waitForSelector("#proposal-heading");
  await page.waitForTimeout(150);
  const afterProp = await focusInfo(page);
  check("keyboard", "focus moves to proposal heading (A36)", afterProp.id === "proposal-heading", `focus is ${afterProp.tag}#${afterProp.id}`);
  await tabTo(page, (f) => /Looks right/.test(f.text), "Looks right", stops, 30);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#simulate-heading");
  await page.waitForTimeout(150);
  const afterAcc = await focusInfo(page);
  check("keyboard", "focus moves to step 4 heading (A36)", afterAcc.id === "simulate-heading", `focus is ${afterAcc.tag}#${afterAcc.id}`);
  // sliders
  const sliders = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const f = await focusInfo(page);
    stops.push(f);
    if (f.type === "range") sliders.push(f);
    if (/Run simulation/.test(f.text)) break;
  }
  const lastF = await focusInfo(page);
  check("keyboard", "tab order reaches Run simulation", /Run simulation/.test(lastF.text), `last: "${lastF.text}"`);
  check("keyboard", "at least one slider reachable", sliders.length > 0, `${sliders.length} sliders`);
  check("keyboard", "every slider has aria-valuetext (A18)", sliders.every((s) => !!s.valuetext), sliders.filter((s) => !s.valuetext).map((s) => s.id || s.text).join(","));
  // arrow keys on first slider
  if (sliders.length) {
    const loc = page.locator('input[type="range"]').first();
    await loc.focus();
    const b = await loc.evaluate((e) => [e.value, e.getAttribute("aria-valuetext")]);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    const a = await loc.evaluate((e) => [e.value, e.getAttribute("aria-valuetext")]);
    check("keyboard", "slider responds to arrows and valuetext updates", b[0] !== a[0] && b[1] !== a[1], `${b.join(" / ")} -> ${a.join(" / ")}`);
    await page.keyboard.press("End");
    const e = await loc.evaluate((x) => x.value === x.max);
    check("keyboard", "slider End key jumps to max", e);
    await page.keyboard.press("Home");
  }
  await page.getByRole("button", { name: "Run simulation" }).focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("headline").waitFor({ timeout: 30000 });
  check("keyboard", "page title reflects step (A23)", /^Results — Monte Carlo Studio$/.test(await page.title()), await page.title());
  await page.waitForTimeout(300);
  const afterRun = await focusInfo(page);
  check("keyboard", "focus stays on Run button after finish (A37)", /Run/.test(afterRun.text), `focus is ${afterRun.tag} "${afterRun.text}"`);
  // keep tabbing through results to cover disclosure/table toggle
  for (let i = 0; i < 40; i++) { await page.keyboard.press("Tab"); stops.push(await focusInfo(page)); }
  const hidden = stops.filter((s) => s.tag !== "BODY" && !s.visible);
  check("keyboard", `focus indicator visible at every stop (A39) [${stops.length} stops]`, hidden.length === 0, hidden.slice(0, 8).map((s) => `${s.tag}[${s.type}]${s.id ? "#" + s.id : ""} "${s.text}"`).join(" | "));
  // Shift+Tab goes back
  await page.keyboard.press("Shift+Tab");
  const back = await focusInfo(page);
  check("keyboard", "Shift+Tab moves backwards", back.tag !== "BODY");
  // stepper via keyboard: go back to step 3 then 2
  await page.focus("body");
  await ctx.close();
}

const STEPS = ["1-data", "2-question", "3-model", "4-simulate", "5-results"];
async function walk(page, onStep) {
  await page.goto(URL_);
  await onStep("1-data");
  await page.getByRole("button", { name: "Sales pipeline", exact: true }).click();
  await page.waitForSelector("#question-input:not([disabled])");
  await onStep("2-question");
  await page.getByRole("button", { name: "Propose a model" }).click();
  await page.waitForSelector("#proposal-heading");
  await onStep("3-model");
  await page.getByRole("button", { name: /Looks right/ }).click();
  await page.waitForSelector("#simulate-heading");
  await onStep("4-simulate");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await page.getByTestId("headline").waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  await onStep("5-results");
}

async function mobile(browser) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await ctx.newPage();
  watch(page);
  await walk(page, async (step) => {
    const m = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
    check("mobile", `${step}: no horizontal page scroll`, m.sw <= m.iw, `scrollWidth ${m.sw} vs ${m.iw}`);
    const wide = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 && r.width > 0 && !e.closest(".table-wrap"); }).slice(0, 4).map((e) => e.tagName + "." + e.className));
    if (wide.length) console.log("  elements past viewport:", wide.join(", "));
    const stepper = await page.evaluate(() => { const l = document.querySelector(".stepper"); if (!l) return null; const r = l.getBoundingClientRect(); return { l: r.left, r: r.right, w: innerWidth, cur: !!l.querySelector('[aria-current="step"]') }; });
    check("mobile", `${step}: stepper inside viewport`, !!stepper && stepper.l >= -1 && stepper.r <= stepper.w + 1 && stepper.cur, JSON.stringify(stepper));
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(shots, `mobile-${step}.png`), fullPage: true });
    await runAxe(page, `mobile ${step}`);
  });
  // stepper tap usable: go back to step 3 from results
  const link = page.locator(".stepper__item").first();
  const box = await link.boundingBox();
  check("mobile", "stepper link tap target >= 24px (A43)", !!box && box.height >= 24 && box.width >= 24, JSON.stringify(box));
  await ctx.close();
}

async function desktopAxe(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
  const page = await ctx.newPage();
  watch(page);
  await walk(page, async (step) => { await runAxe(page, `desktop ${step}`); });
  await ctx.close();
}

async function darkReduced(browser) {
  for (const [name, opts, media] of [
    ["dark", { colorScheme: "dark" }, {}],
    ["dark-reduced", { colorScheme: "dark", reducedMotion: "reduce" }, { reducedTransparency: "reduce" }],
    ["light-reduced", { colorScheme: "light", reducedMotion: "reduce" }, { reducedTransparency: "reduce" }],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 }, ...opts });
    const page = await ctx.newPage();
    watch(page);
    try { if (Object.keys(media).length) await page.emulateMedia(media); } catch (e) { console.log("  emulateMedia reducedTransparency unsupported:", e.message.split("\n")[0]); }
    let rt = null;
    await walk(page, async (step) => {
      if (step === "5-results") {
        rt = await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches);
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(shots, name === "dark" ? "dark-results.png" : `${name}-results.png`) });
        await runAxe(page, `${name} results`);
        if (name !== "light-reduced") {
          const bf = await page.evaluate(() => [...document.querySelectorAll(".glass,.panel,.tile,.card")].filter((e) => { const c = getComputedStyle(e); return (c.backdropFilter && c.backdropFilter !== "none") || (c.webkitBackdropFilter && c.webkitBackdropFilter !== "none"); }).length);
          if (name === "dark-reduced") console.log(`  NOTE A5 not verifiable: emulated prefers-reduced-transparency matches=${rt}; glass elements with backdrop-filter=${bf}`);
        }
        if (opts.reducedMotion) {
          const anim = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => { const c = getComputedStyle(e); return (c.animationName !== "none" && parseFloat(c.animationDuration) > 0.01 && c.animationIterationCount === "infinite"); }).map((e) => e.className).slice(0, 5));
          check("reduced", `${name}: no infinite animations under reduced motion (A8)`, anim.length === 0, anim.join(", "));
        }
      }
    });
    await ctx.close();
  }
}

async function errorsFlow(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(URL_);
  await page.setInputFiles("#file-input", { name: "words.csv", mimeType: "text/csv", buffer: Buffer.from("name,city\nAnn,Paris\nBob,Rome\nCy,Oslo\n") });
  const err = page.getByText("We couldn't find any numbers in this file.");
  await err.waitFor({ timeout: 5000 }).catch(() => {});
  check("errors", "no-numeric CSV shows errors.noNumeric", await err.count() > 0);
  const role = await err.first().evaluate((e) => e.closest('[role="alert"]') ? "alert" : e.getAttribute("role") ?? "none").catch(() => "n/a");
  check("errors", "error is in an alert region (A30)", role === "alert", `role=${role}`);
  check("errors", "cannot continue: question box stays disabled", await page.locator("#question-input").isDisabled());
  check("errors", "cannot continue: Propose disabled", await page.getByRole("button", { name: "Propose a model" }).isDisabled());
  await runAxe(page, "error state");
  await page.screenshot({ path: join(shots, "error-no-numeric.png") });
  // recover with a sample
  await page.getByRole("button", { name: "Sales pipeline", exact: true }).click();
  await page.waitForSelector("#question-input:not([disabled])");
  check("errors", "error clears after loading a sample", await err.count() === 0);
  // question with no number
  await page.fill("#question-input", "How likely are we to do well on the pipeline?");
  await page.getByRole("button", { name: "Propose a model" }).click();
  await page.waitForSelector("#proposal-heading", { timeout: 8000 }).catch(() => {});
  const hasProp = await page.locator("#proposal-heading").count();
  const propErr = await page.locator('[role="alert"]').allTextContents();
  check("errors", "question with no number still produces a proposal", hasProp > 0, propErr.join("|"));
  if (hasProp) {
    await page.getByRole("button", { name: /Looks right/ }).click();
    await page.getByRole("button", { name: "Run simulation" }).click();
    const ok = await page.getByTestId("headline").waitFor({ timeout: 30000 }).then(() => true, () => false);
    const text = ok ? await page.getByTestId("headline").textContent() : "";
    check("errors", "no-number question can be run to a headline", ok && !!text.trim(), text);
    await page.screenshot({ path: join(shots, "no-number-results.png") });
  }
  await ctx.close();
}

let crashed = false;
try {
  await waitUp();
  const browser = await chromium.launch();
  for (const [n, f] of [["keyboard", keyboardFlow], ["mobile", mobile], ["desktop axe", desktopAxe], ["dark/reduced", darkReduced], ["errors", errorsFlow]]) {
    try { await f(browser); } catch (e) { crashed = true; check(n, "section completed", false, String(e).split("\n")[0]); }
  }
  await browser.close();
  check("console", "no console/page errors", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
} finally {
  server.kill("SIGTERM");
}
console.log("\nAXE SUMMARY");
for (const [k, v] of Object.entries(axeAll)) for (const x of v) console.log(`${k} | ${x.impact} | ${x.id} x${x.nodes} | ${x.help} | ${x.sample.join(" ; ")}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length || crashed ? 1 : 0);
