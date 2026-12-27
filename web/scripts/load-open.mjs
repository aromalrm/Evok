// Fires N "open the app" requests (GET /api/feed, each as a different signed-in user) at once.
import { readFileSync } from "node:fs";
const [base, tokenFile, nArg] = process.argv.slice(2);
const tokens = readFileSync(tokenFile, "utf8").split("\n").filter(Boolean);
const n = Math.min(Number(nArg), tokens.length);
const times = [], codes = {};
const t0 = Date.now();
await Promise.all(tokens.slice(0, n).map(async (tok) => {
  const s = Date.now();
  let code = "err";
  try {
    const r = await fetch(`${base}/api/feed`, { headers: { cookie: `evok_session=${tok}` } });
    code = r.status; await r.arrayBuffer();
  } catch { /* connection refused or reset */ }
  times.push(Date.now() - s); codes[code] = (codes[code] ?? 0) + 1;
}));
times.sort((a, b) => a - b);
const p = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))];
console.log(`${n} at once: ${((Date.now() - t0) / 1000).toFixed(1)}s total, median ${p(0.5)}ms, p95 ${p(0.95)}ms, slowest ${p(1)}ms, results ${JSON.stringify(codes)}`);
