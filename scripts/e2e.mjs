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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
  const merrors = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) merrors.push(m.text());
  });
  page.on("pageerror", (e) => merrors.push(String(e)));
  await page.route("**/api/cfb*", (route) => {
    const u = new URL(route.request().url());
    const body =
      u.searchParams.get("action") === "teams"
        ? teams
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
