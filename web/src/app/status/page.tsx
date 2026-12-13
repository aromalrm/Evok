import { HealthStatus } from "../health-status";

export const metadata = { title: "Evok · Status" };

export default function StatusPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 bg-zinc-50 px-6 py-24 dark:bg-black">
      <h1 className="text-2xl font-semibold tracking-tight">Evok status</h1>
      <HealthStatus />
    </main>
  );
}
