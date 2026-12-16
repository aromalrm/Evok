import { HealthStatus } from "../health-status";

export const metadata = { title: "Evok · Status" };

export default function StatusPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-24">
      <h1 className="text-2xl font-semibold tracking-tight">Evok status</h1>
      <HealthStatus />
    </main>
  );
}
