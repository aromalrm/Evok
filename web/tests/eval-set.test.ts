import { describe, expect, it, vi } from "vitest";
import type { Ranker } from "@/server/ranking/ai";
import { loadEvalSet, runEval, summarise } from "../eval/rank-eval";

describe("ranking eval set", () => {
  const set = loadEvalSet();

  it("has 50 unique, labelled emails", () => {
    expect(set.emails).toHaveLength(50);
    expect(new Set(set.emails.map((e) => e.id)).size).toBe(50);
    for (const e of set.emails) {
      expect(e.from && e.subject && e.body).toBeTruthy();
      expect(["action", "reply", "fyi", "promo"]).toContain(e.category);
    }
    expect(set.emails.filter((e) => e.important).length).toBeGreaterThanOrEqual(10);
  });

  it("rules never bury an important email, and catch the bulk ones", async () => {
    const neverCalled = { model: "none", promptVersion: "none", rank: vi.fn(async () => null) } satisfies Ranker;
    const rows = await runEval(set, neverCalled);
    expect(rows.filter((r) => r.important && r.source === "rules")).toEqual([]);
    const ruled = rows.filter((r) => r.source === "rules");
    expect(ruled.length).toBeGreaterThanOrEqual(20);
    expect(ruled.every((r) => r.score < 30)).toBe(true);
  });

  it("scores a perfect ranker as 10/10 and a reversed one as failing", async () => {
    const oracle: Ranker = {
      model: "oracle",
      promptVersion: "oracle",
      rank: async (i) => {
        const e = set.emails.find((x) => x.subject === i.subject)!;
        return { category: e.category, score: e.important ? 90 : 40, summary: "", dueDate: null, needsReply: false };
      },
    };
    expect(summarise(await runEval(set, oracle)).top10Important).toBe(10);
    const reversed: Ranker = { ...oracle, rank: async (i) => ({ ...(await oracle.rank(i))!, score: set.emails.find((x) => x.subject === i.subject)!.important ? 35 : 95 }) };
    expect(summarise(await runEval(set, reversed)).top10Important).toBeLessThan(8);
  });
});
