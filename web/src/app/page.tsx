import { HealthStatus } from "./health-status";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 bg-zinc-50 px-6 py-24 dark:bg-black">
      <div className="text-center">
        <h1 className="text-4xl font-semibold tracking-tight">Evok</h1>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">Clear your inbox in minutes.</p>
      </div>
      <HealthStatus />
    </main>
  );
}
