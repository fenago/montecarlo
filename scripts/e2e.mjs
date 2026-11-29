// End-to-end check: drives the built app (run `npm run build` first) through every sample.
// Usage: node scripts/e2e.mjs   (starts and stops `vite preview` itself)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "docs", "qa", "screenshots");
mkdirSync(shots, { recursive: true });
const PORT = process.env.E2E_PORT ?? "4173";
const URL_ = `http://localhost:${PORT}/`;

const samples = [
  { id: "sales_pipeline", chip: "Sales pipeline" },
  { id: "project_estimates", chip: "Project estimates" },
  { id: "monthly_financials", chip: "Monthly financials" },
  { id: "inventory_demand", chip: "Inventory demand" },
];

const server = spawn(join(root, "node_modules/.bin/vite"), ["preview", "--port", PORT, "--strictPort"], { cwd: root, stdio: "ignore" });
const stop = () => server.kill("SIGTERM");
process.on("exit", stop);

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(URL_)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not start");
}

let failed = false;
try {
  await waitUp();
  const browser = await chromium.launch();
  for (const s of samples) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("console", (m) => {
      // /api/* does not exist under plain `vite preview`; that 404 is expected and handled by the app.
      if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(URL_);
    await page.getByRole("button", { name: s.chip, exact: true }).click();
    await page.getByRole("button", { name: "Propose a model" }).click();
    await page.getByRole("button", { name: /Looks right/ }).click();
    await page.getByRole("button", { name: "Run simulation" }).click();
    const headline = page.getByTestId("headline");
    await headline.waitFor({ timeout: 30000 });
    const text = (await headline.textContent()) ?? "";
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shots, `${s.id}.png`) });
    console.log(`${s.id}: ${text}`);
    if (!text.trim()) {
      failed = true;
      console.error(`  FAIL: empty headline`);
    }
    if (errors.length) {
      failed = true;
      console.error(`  FAIL: console errors`, errors);
    }
    await page.close();
  }
  const fail = (msg) => {
    failed = true;
    console.error(`  FAIL: ${msg}`);
  };
  const watchErrors = (page, list) => {
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text())) list.push(m.text());
    });
    page.on("pageerror", (e) => list.push(String(e)));
  };

  // Notes flow: a typed note is echoed under "We'll use this"; changing it after proposing marks the proposal out of date.
  {
    const errs = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
    watchErrors(page, errs);
    await page.goto(URL_);
    await page.getByRole("button", { name: "Monthly financials", exact: true }).click();
    await page.getByLabel(/Tell us about this data/).fill("Sept 2024 revenue included a one-off $50k");
    const use = page.locator(".understood");
    await use.waitFor({ timeout: 5000 });
    const useText = (await use.textContent()) ?? "";
    console.log(`notes echo: ${useText}`);
    if (!/We'll use this/.test(useText) || !/50k/.test(useText)) fail("note not echoed under We'll use this");
    await page.screenshot({ path: join(shots, "data-step.png"), fullPage: true });
    await page.getByRole("button", { name: "Propose a model" }).click();
    await page.getByText(/From your notes:/).waitFor({ timeout: 10000 });
    await page.locator(".quality .badge").filter({ hasText: /Solid|Usable|Shaky/ }).waitFor({ timeout: 30000 });
    await page.screenshot({ path: join(shots, "model-quality.png"), fullPage: true });
    // changing the notes afterwards marks the proposal out of date (not cleared)
    await page.getByLabel(/Tell us about this data/).fill("Sept 2024 revenue included a one-off $50k. The business is seasonal.");
    await page.getByText(/You've changed your data settings/).waitFor({ timeout: 5000 });
    if (!(await page.getByRole("button", { name: /Looks right/ }).isDisabled())) fail("Looks right should wait for Propose again");
    await page.getByRole("button", { name: "Propose again" }).click();
    await page.getByRole("button", { name: /Looks right/ }).isEnabled();
    await page.getByRole("button", { name: /Looks right/ }).click();
    await page.getByRole("button", { name: "Run simulation" }).click();
    await page.getByTestId("headline").waitFor({ timeout: 30000 });
    if (errs.length) fail(`console errors ${errs}`);
    await page.close();
  }

  // Check fix + undo: a series with one big value raises "worth fixing"; the fix removes it; Undo brings it back.
  {
    const errs = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
    watchErrors(page, errs);
    const csv = ["month,revenue", ...Array.from({ length: 14 }, (_, i) => `${i < 12 ? 2025 : 2026}-${String((i % 12) + 1).padStart(2, "0")}-01,${i === 8 ? 400 : 100 + i * 3 + ((i * 5) % 7) - 3}`)].join("\n");
    await page.goto(URL_);
    await page.locator("#file-input").setInputFiles({ name: "spike.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.locator("#question-input").fill("What will revenue add up to over the next 6 months?");
    await page.getByRole("button", { name: "Propose a model" }).click();
    const finding = page.locator(".checks__item").filter({ hasText: /unusual value/ });
    await finding.waitFor({ timeout: 30000 });
    await page.screenshot({ path: join(shots, "model-checks.png"), fullPage: true });
    await finding.getByRole("button", { name: /Leave (them|it) out/ }).click();
    await page.locator(".note--toast").filter({ hasText: /done/ }).waitFor({ timeout: 5000 });
    await page.locator(".checks__item").filter({ hasText: /unusual value/ }).waitFor({ state: "detached", timeout: 30000 });
    console.log("check fix applied: finding gone");
    await page.locator(".note--toast").getByRole("button", { name: "Undo" }).click();
    await page.locator(".checks__item").filter({ hasText: /unusual value/ }).waitFor({ timeout: 30000 });
    console.log("check fix undone: finding back");
    // dismiss and bring back
    await page.locator(".checks__item").filter({ hasText: /unusual value/ }).getByRole("button", { name: /Dismiss this check/ }).click();
    await page.getByText(/Dismissed checks \(1\)/).click();
    await page.getByRole("button", { name: "Bring back" }).click();
    await page.locator(".checks__item").filter({ hasText: /unusual value/ }).waitFor({ timeout: 5000 });
    if (errs.length) fail(`console errors ${errs}`);
    await page.close();
  }

  // A column switched off stays in the list so it can be switched back on (journeys criterion 31).
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
    await page.goto(URL_);
    await page.getByRole("button", { name: "Monthly financials", exact: true }).click();
    const row = page.locator(".columns-table tbody tr").filter({ has: page.locator("code", { hasText: "new_customers" }) });
    await row.locator("button[role=switch]").click();
    await page.waitForTimeout(200);
    if ((await row.count()) !== 1 || (await row.locator("button[role=switch]").getAttribute("aria-checked")) !== "false") fail("excluded column vanished from the columns list");
    await row.locator("button[role=switch]").click();
    if ((await row.locator("button[role=switch]").getAttribute("aria-checked")) !== "true") fail("column could not be switched back on");
    console.log("column off/on: row stays listed");
    await page.close();
  }

  // Phone: the data step with columns, notes and preparation must not overflow.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await page.goto(URL_);
    await page.getByRole("button", { name: "Sales pipeline", exact: true }).click();
    await page.getByLabel(/Tell us about this data/).fill("Each row is a deal. Amounts are in USD.");
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) fail(`phone data step overflows by ${overflow}px`);
    await page.screenshot({ path: join(shots, "data-step-phone.png"), fullPage: true });
    await page.close();
  }

  // Matchup flow with a mocked /api/cfb (plain `vite preview` has no Netlify functions).
  const teams = [
    { id: "61", name: "Georgia Bulldogs", abbreviation: "UGA", logo: null },
    { id: "333", name: "Alabama Crimson Tide", abbreviation: "ALA", logo: null },
  ];
  const mkGames = (base) =>
    Array.from({ length: 11 }, (_, i) => ({
      date: `2026-09-${String(i + 1).padStart(2, "0")}T18:00:00Z`,
      week: i + 1,
      opponent: `Opp ${i}`,
      opponentId: String(1000 + i),
      homeAway: i % 2 ? "home" : "away",
      pointsFor: base + ((i * 7) % 11) - 4,
      pointsAgainst: 17 + ((i * 5) % 9) - 3,
      won: true,
    }));
  // A small round-robin league for action=season, so the opponent-adjusted rating path (not the schedule fallback) runs.
  const league = [...teams.map((t) => t.id), ...Array.from({ length: 10 }, (_, i) => String(1001 + i))];
  const names = new Map([...teams.map((t) => [t.id, t.name]), ...league.slice(2).map((id) => [id, `Team ${id}`])]);
  const strength = (id) => (id === "61" ? 9 : id === "333" ? 6 : ((Number(id) * 7) % 11) - 5);
  const seasonGames = [];
  for (let round = 0; round < league.length - 1; round++) {
    const ring = [league[0], ...league.slice(1).map((_, k) => league[1 + ((k + round) % (league.length - 1))])];
    for (let i = 0; i < league.length / 2; i++) {
      const [h, a] = round % 2 ? [ring[i], ring[league.length - 1 - i]] : [ring[league.length - 1 - i], ring[i]];
      const n = seasonGames.length;
      const margin = Math.round(strength(h) - strength(a) + 2.5 + (((n * 37) % 15) - 7));
      const m = margin === 0 ? 1 : margin;
      const away = 24 + ((n * 13) % 10);
      seasonGames.push({
        id: String(9000 + n),
        season: 2026,
        seasonType: 2,
        week: round + 1,
        date: `2026-09-${String(1 + round * 2).padStart(2, "0")}T18:00:00Z`,
        neutral: false,
        homeId: h,
        home: names.get(h),
        homeScore: Math.max(0, away + m),
        awayId: a,
        away: names.get(a),
        awayScore: away,
        homeConf: "1",
        awayConf: "1",
      });
    }
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
  const merrors = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) merrors.push(m.text());
  });
  page.on("pageerror", (e) => merrors.push(String(e)));
  await page.route("**/api/cfb*", (route) => {
    const u = new URL(route.request().url());
    const action = u.searchParams.get("action");
    const body =
      action === "teams"
        ? teams
        : action === "season"
          ? { season: 2026, games: seasonGames, fbsTeamIds: league, fetchedAt: "2026-11-28T12:00:00Z", complete: true, missing: [] }
          : { team: teams.find((t) => t.id === u.searchParams.get("team")), season: 2026, games: mkGames(u.searchParams.get("team") === "61" ? 34 : 31) };
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto(URL_);
  await page.getByRole("button", { name: "College football (live)" }).click();
  await page.getByLabel("Team A").fill("Georgia Bulldogs");
  await page.getByLabel("Team B").fill("Alabama Crimson Tide");
  await page.getByRole("radio", { name: "Team A at home" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, "matchup.png") });
  await page.getByRole("button", { name: "Load games & propose model" }).click();
  await page.getByRole("button", { name: /Looks right/ }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  const mh = await page.getByTestId("headline").textContent();
  console.log(`matchup: ${mh}`);
  if (!/beats/.test(mh ?? "")) {
    failed = true;
    console.error("  FAIL: matchup headline");
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, "matchup-result.png") });
  // The rating path was used: the results show where the ratings come from, with rank context for both teams.
  const ctxText = (await page.getByRole("heading", { name: "Where these ratings come from" }).locator("..").textContent()) ?? "";
  console.log(`matchup context: ${ctxText}`);
  if (!/Live ESPN results as of Nov 28, 2026/.test(ctxText) || !/Georgia Bulldogs.*#\d+ of/.test(ctxText)) {
    failed = true;
    console.error("  FAIL: rating context card missing (season path not used?)");
  }
  // Same data, a totals question: headline is "X% chance the total goes over N".
  await page.getByRole("button", { name: "Back to model" }).click();
  await page.locator("#question-input").fill("What's the chance Georgia Bulldogs and Alabama Crimson Tide combine for over 52.5 total points?");
  await page.getByRole("button", { name: "Propose a model" }).click();
  await page.getByRole("button", { name: /Looks right/ }).click();
  await page.getByRole("button", { name: /Run simulation|Run again/ }).click();
  await page.getByTestId("headline").filter({ hasText: /total goes over/ }).waitFor({ timeout: 30000 });
  const th = await page.getByTestId("headline").textContent();
  console.log(`totals: ${th}`);
  if (!/chance the total goes over 52\.5/.test(th ?? "")) {
    failed = true;
    console.error("  FAIL: totals headline");
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, "matchup-total.png") });
  if (merrors.length) {
    failed = true;
    console.error("  FAIL: console errors", merrors);
  }
  await page.close();
  await browser.close();
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  stop();
}
process.exit(failed ? 1 : 0);
