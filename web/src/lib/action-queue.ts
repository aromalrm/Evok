export type QueuedActionType = "done" | "later" | "undo" | "bulk_done";

export type QueuedAction = {
  clientActionId: string;
  /** For bulk_done, a key of its own (`bulk:<id>`); the threads are in threadIds. */
  threadId: string;
  type: QueuedActionType;
  snoozeUntil?: string;
  threadIds?: string[];
  /** Not sent before this time (the undo window). */
  dueAt: number;
  attempts: number;
  nextTryAt: number;
};

/** ok: applied. drop: permanent failure, discard. retry: try again later. reauth: stop until signed in. */
export type SendResult = "ok" | "drop" | "retry" | "reauth";

export interface QueueStorage {
  load(): QueuedAction[];
  save(queue: QueuedAction[]): void;
}

export const UNDO_WINDOW_MS = 5000;

export function newClientActionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Persistent outbox for triage actions. Actions wait out the undo window, survive reloads
 * and offline periods, and are retried with backoff. The server is idempotent by
 * clientActionId, so a retry after an unseen success is harmless.
 */
export class ActionQueue {
  private queue: QueuedAction[];
  private inFlight = new Set<string>();
  private flushing = false;
  private blocked = false;

  constructor(
    private storage: QueueStorage,
    private send: (action: QueuedAction) => Promise<SendResult>,
    private now: () => number = Date.now,
    private hooks: { onDrop?: (a: QueuedAction) => void; onReauth?: () => void } = {},
  ) {
    this.queue = storage.load();
  }

  enqueue(action: Omit<QueuedAction, "dueAt" | "attempts" | "nextTryAt">, delayMs = UNDO_WINDOW_MS): QueuedAction {
    const at = this.now() + delayMs;
    const queued = { ...action, dueAt: at, attempts: 0, nextTryAt: at };
    this.queue.push(queued);
    this.persist();
    return queued;
  }

  /** Removes an action that has not been sent yet. Returns false if it is gone or in flight. */
  cancel(clientActionId: string): boolean {
    if (this.inFlight.has(clientActionId)) return false;
    const before = this.queue.length;
    this.queue = this.queue.filter((a) => a.clientActionId !== clientActionId);
    this.persist();
    return this.queue.length < before;
  }

  pending(): readonly QueuedAction[] {
    return this.queue;
  }

  /** Drops every pending action and stops sending (account deleted). */
  clear() {
    this.blocked = true;
    this.queue = [];
    this.persist();
  }

  /** Allows sending again after the user signs back in. */
  unblock() {
    this.blocked = false;
  }

  async flush(): Promise<void> {
    if (this.flushing || this.blocked) return;
    this.flushing = true;
    try {
      // Oldest first. Actions on one thread stay in order: while one waits (undo window or
      // backoff), later actions on that thread wait too, so an "undo" never overtakes its action.
      const waitingThreads = new Set<string>();
      for (const action of [...this.queue].sort((a, b) => a.dueAt - b.dueAt)) {
        const now = this.now();
        if (waitingThreads.has(action.threadId) || action.dueAt > now || action.nextTryAt > now) {
          waitingThreads.add(action.threadId);
          continue;
        }
        if (!this.queue.includes(action)) continue;
        this.inFlight.add(action.clientActionId);
        let result: SendResult;
        try {
          result = await this.send(action);
        } catch {
          result = "retry";
        } finally {
          this.inFlight.delete(action.clientActionId);
        }
        if (result === "ok" || result === "drop") {
          this.queue = this.queue.filter((a) => a !== action);
          if (result === "drop") this.hooks.onDrop?.(action);
        } else if (result === "retry") {
          action.attempts += 1;
          action.nextTryAt = this.now() + Math.min(1000 * 2 ** action.attempts, 60_000);
          waitingThreads.add(action.threadId);
        } else {
          this.blocked = true;
          this.persist();
          this.hooks.onReauth?.();
          return;
        }
        this.persist();
      }
    } finally {
      this.flushing = false;
    }
  }

  private persist() {
    this.storage.save(this.queue);
  }
}

export function localStorageQueue(key = "evok:outbox"): QueueStorage {
  return {
    load() {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) ?? "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    save(queue) {
      localStorage.setItem(key, JSON.stringify(queue));
    },
  };
}

/** Maps an HTTP response from POST /api/actions (or /bulk) to a queue result. */
export async function sendResultFor(res: Response): Promise<SendResult> {
  if (res.ok) return "ok";
  if (res.status === 401) return "reauth";
  if (res.status === 400 || res.status === 404 || res.status === 409) return "drop";
  return "retry";
}
