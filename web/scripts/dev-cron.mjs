// Local stand-in for Cloud Scheduler: calls the tick endpoint every 30 s.
// Usage (second CMD window, inside web\): npm run cron:dev
import "dotenv/config";

const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error("Set CRON_SECRET in .env first.");
  process.exit(1);
}

async function tick() {
  try {
    const res = await fetch(`${base}/api/cron/tick`, { headers: { Authorization: `Bearer ${secret}` } });
    console.log(new Date().toLocaleTimeString(), res.status, JSON.stringify(await res.json()));
  } catch (err) {
    console.log(new Date().toLocaleTimeString(), "error:", err.message);
  }
}

await tick();
setInterval(tick, 30_000);
