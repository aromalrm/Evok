// Live ranking eval against the real model. Costs a few cents. Run: npm run eval:rank
// Needs ANTHROPIC_API_KEY (in web/.env). Run it whenever src/server/prompts/rank-*.ts changes.
import { expect, it } from "vitest";
import { rankerFromEnv } from "@/server/ranking/ai";
import { loadEvalSet, runEval, summarise } from "./rank-eval";

it.skipIf(!process.env.ANTHROPIC_API_KEY)("ranking eval: 8 of the top 10 matter", { timeout: 300_000 }, async () => {
  const ranker = rankerFromEnv()!;
  const rows = await runEval(loadEvalSet(), ranker);
  const s = summarise(rows);
  console.log(`\nPrompt ${ranker.promptVersion} on ${ranker.model}`);
  console.log(`Top 10: ${s.top10Important}/10 important (target 8+)`);
  console.log(`Important emails in the top ${s.importantTotal}: ${s.importantInTop15}/${s.importantTotal}`);
  console.log(`Category accuracy: ${(s.categoryAccuracy * 100).toFixed(0)}%`);
  console.log(`Important emails scored low (<30): ${s.lowPriorityMistakes.join(", ") || "none"}`);
  console.log(`Failed calls: ${s.failed.join(", ") || "none"}`);
  console.log(s.top10.join("\n"));
  expect(s.top10Important).toBeGreaterThanOrEqual(8);
});
