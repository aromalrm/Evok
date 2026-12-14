// Runs the ranking pipeline (rules, then the model) over the labelled eval set.
// Used by tests/eval-set.test.ts (offline, fake model) and eval/rank.eval.ts (real model).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Ranker, RankOutput } from "@/server/ranking/ai";
import { applyRules } from "@/server/ranking/rules";
import { parseAddress } from "@/server/sync/parse";

export type EvalEmail = {
  id: string;
  from: string;
  subject: string;
  body: string;
  important: boolean;
  category: RankOutput["category"];
  labels?: string[];
  headers?: { name: string; value: string }[];
};

export type EvalSet = { userEmail: string; sentAt: string; emails: EvalEmail[] };

export type EvalRow = { id: string; important: boolean; expected: string; category: string; score: number; source: "rules" | "model" | "failed" };

export function loadEvalSet(): EvalSet {
  return JSON.parse(readFileSync(fileURLToPath(new URL("./rank-set.json", import.meta.url)), "utf8")) as EvalSet;
}

const header = (e: EvalEmail, name: string) => e.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

export async function runEval(set: EvalSet, ranker: Ranker, concurrency = 5): Promise<EvalRow[]> {
  const rows: EvalRow[] = [];
  let i = 0;
  const work = async () => {
    while (i < set.emails.length) {
      const e = set.emails[i++];
      const base = { id: e.id, important: e.important, expected: e.category };
      const rule = applyRules({
        fromEmail: parseAddress(e.from).email,
        labels: e.labels ?? ["INBOX"],
        isSentByUser: false,
        bulkHeaders: {
          listUnsubscribe: header(e, "List-Unsubscribe") !== null,
          listId: header(e, "List-Id") !== null,
          precedence: header(e, "Precedence")?.toLowerCase() ?? null,
          autoSubmitted: header(e, "Auto-Submitted")?.toLowerCase() ?? null,
        },
      });
      if (rule) {
        rows.push({ ...base, category: rule.category, score: rule.score, source: "rules" });
        continue;
      }
      const out = await ranker.rank({
        userEmail: set.userEmail,
        from: e.from,
        to: set.userEmail,
        cc: null,
        subject: e.subject,
        sentAt: new Date(set.sentAt),
        body: e.body,
        messageCount: 1,
        userRepliedInThread: false,
      });
      rows.push(out ? { ...base, category: out.category, score: out.score, source: "model" } : { ...base, category: "-", score: 50, source: "failed" });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, work));
  return set.emails.map((e) => rows.find((r) => r.id === e.id)!);
}

/** The PRD check: at least 8 of the top 10 are ones the user agrees matter. */
export function summarise(rows: EvalRow[]) {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  const top10 = sorted.slice(0, 10);
  const important = rows.filter((r) => r.important);
  const scored = rows.filter((r) => r.source !== "failed");
  return {
    top10Important: top10.filter((r) => r.important).length,
    importantInTop15: sorted.slice(0, important.length).filter((r) => r.important).length,
    importantTotal: important.length,
    categoryAccuracy: scored.filter((r) => r.category === r.expected).length / Math.max(scored.length, 1),
    lowPriorityMistakes: rows.filter((r) => r.important && r.score < 30).map((r) => r.id),
    failed: rows.filter((r) => r.source === "failed").map((r) => r.id),
    top10: top10.map((r) => `${r.score.toString().padStart(3)} ${r.important ? "✓" : "✗"} ${r.id}`),
  };
}
