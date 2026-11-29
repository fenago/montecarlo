import { afterEach, describe, expect, it, vi } from "vitest";
const { default: handler } = await import("../cfb.mjs");

const headerBody = (id: string, date: string) => ({
  sports: [
    {
      leagues: [
        {
          events: [
            {
              id,
              date,
              seasonType: 2,
              week: 1,
              fullStatus: { type: { completed: true } },
              neutralSite: false,
              competitors: [
                { id: "61", displayName: "Georgia Bulldogs", homeAway: "home", score: "28" },
                { id: "57", displayName: "Florida Gators", homeAway: "away", score: "21" },
              ],
            },
          ],
        },
      ],
    },
  ],
});
const teamsBody = { sports: [{ leagues: [{ teams: [{ team: { id: "61", displayName: "Georgia Bulldogs" } }, { team: { id: "57", displayName: "Florida Gators" } }] }] }] };

describe("/api/cfb?action=season", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("merges every weekly window, adds FBS ids and caches a complete season", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/teams?")) return new Response(JSON.stringify(teamsBody));
        n++;
        const from = /dates=(\d{8})/.exec(url)![1];
        const date = `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}T20:00Z`;
        return new Response(JSON.stringify(headerBody(String(4000 + n), date)));
      }),
    );
    const res = await handler(new Request("https://x.test/api/cfb?action=season&season=2025"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600, stale-while-revalidate=86400");
    const body = (await res.json()) as { games: unknown[]; complete: boolean; missing: string[]; fbsTeamIds: string[] };
    expect(body.complete).toBe(true);
    expect(body.missing).toEqual([]);
    expect(body.games).toHaveLength(24);
    expect(body.fbsTeamIds).toEqual(["57", "61"]);
  });

  it("reports failed windows instead of silently returning a partial season", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/teams?")) return new Response(JSON.stringify(teamsBody));
        if (url.includes("dates=20251001")) return new Response("nope", { status: 500 });
        return new Response(JSON.stringify(headerBody("1", "2025-09-06T20:00Z")));
      }),
    );
    const res = await handler(new Request("https://x.test/api/cfb?action=season&season=2025"));
    const body = (await res.json()) as { complete: boolean; missing: string[] };
    expect(body.complete).toBe(false);
    expect(body.missing).toEqual(["20251001-20251007"]);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
  });

  it("validates the season and returns 502 when ESPN has nothing", async () => {
    expect((await handler(new Request("https://x.test/api/cfb?action=season&season=abc"))).status).toBe(400);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
    expect((await handler(new Request("https://x.test/api/cfb?action=season&season=2025"))).status).toBe(502);
  });
});
