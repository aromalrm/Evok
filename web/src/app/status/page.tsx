import { HealthStatus } from "../health-status";
import { Wordmark } from "../onboarding";

export const metadata = { title: "Evok · Status" };

export default function StatusPage() {
  return (
    <main className="flex flex-1 flex-col items-center gap-8 px-6 py-16">
      <Wordmark />
      <div className="w-full max-w-xl">
        <h1 className="font-display text-4xl">Status</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Setup checklist for <span className="font-semibold">docs/DEPLOY.md</span>. It shows whether each setting is present and well-formed, never its value.
        </p>
      </div>
      <HealthStatus />
    </main>
  );
}
