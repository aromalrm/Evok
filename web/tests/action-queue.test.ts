import { describe, expect, it, vi } from "vitest";
import { ActionQueue, sendResultFor, type QueuedAction, type QueueStorage, type SendResult } from "@/lib/action-queue";

function memoryStorage(initial: QueuedAction[] = []): QueueStorage & { saved: QueuedAction[] } {
  const s = {
    saved: initial,
    load: () => JSON.parse(JSON.stringify(s.saved)),
    save: (q: QueuedAction[]) => {
      s.saved = JSON.parse(JSON.stringify(q));
    },
  };
  return s;
}

function setup(results: SendResult[] = []) {
  let now = 1_000_000;
  const sent: QueuedAction[] = [];
  const storage = memoryStorage();
  const send = vi.fn(async (a: QueuedAction) => {
    sent.push(a);
    return results.shift() ?? "ok";
  });
  const onReauth = vi.fn();
  const queue = new ActionQueue(storage, send, () => now, { onReauth });
  return { queue, storage, sent, send, onReauth, advance: (ms: number) => (now += ms) };
}

const action = (id: string, type: QueuedAction["type"] = "done") => ({ clientActionId: id, threadId: "t-1", type });

describe("ActionQueue", () => {
  it("waits out the 5 s undo window before sending", async () => {
    const { queue, sent, advance } = setup();
    queue.enqueue(action("a1"));
    await queue.flush();
    expect(sent).toHaveLength(0);
    advance(5000);
    await queue.flush();
    expect(sent.map((a) => a.clientActionId)).toEqual(["a1"]);
    expect(queue.pending()).toHaveLength(0);
  });

  it("undo inside the window cancels without ever contacting the server", async () => {
    const { queue, sent, advance } = setup();
    queue.enqueue(action("a1"));
    expect(queue.cancel("a1")).toBe(true);
    advance(10_000);
    await queue.flush();
    expect(sent).toHaveLength(0);
  });

  it("cancel returns false once the action has been sent", async () => {
    const { queue, advance } = setup();
    queue.enqueue(action("a1"));
    advance(5000);
    await queue.flush();
    expect(queue.cancel("a1")).toBe(false);
  });

  it("survives a reload (persisted to storage)", async () => {
    const { queue, storage } = setup();
    queue.enqueue(action("a1"));
    const reloaded = new ActionQueue(storage, async () => "ok", () => 2_000_000);
    expect(reloaded.pending().map((a) => a.clientActionId)).toEqual(["a1"]);
  });

  it("keeps actions while offline and retries with backoff, in order", async () => {
    const { queue, sent, advance } = setup(["retry", "retry", "ok", "ok"]);
    queue.enqueue(action("a1"), 0);
    queue.enqueue(action("a2", "undo"), 0);
    await queue.flush(); // a1 fails; a2 must not overtake it
    expect(sent.map((a) => a.clientActionId)).toEqual(["a1"]);
    await queue.flush(); // still backing off
    expect(sent).toHaveLength(1);
    advance(2000);
    await queue.flush(); // a1 fails again
    advance(4000);
    await queue.flush(); // a1 ok, then a2 ok
    expect(sent.map((a) => a.clientActionId)).toEqual(["a1", "a1", "a1", "a2"]);
    expect(queue.pending()).toHaveLength(0);
  });

  it("a stuck thread does not hold up other threads", async () => {
    const { queue, sent } = setup(["retry", "ok"]);
    queue.enqueue({ clientActionId: "a1", threadId: "t-1", type: "done" }, 0);
    queue.enqueue({ clientActionId: "b1", threadId: "t-2", type: "done" }, 0);
    await queue.flush();
    expect(sent.map((a) => a.clientActionId)).toEqual(["a1", "b1"]);
    expect(queue.pending().map((a) => a.clientActionId)).toEqual(["a1"]);
  });

  it("treats a thrown network error as retry", async () => {
    const storage = memoryStorage();
    const queue = new ActionQueue(storage, async () => { throw new TypeError("Failed to fetch"); }, () => 0);
    queue.enqueue(action("a1"), 0);
    await queue.flush();
    expect(queue.pending()[0].attempts).toBe(1);
  });

  it("drops permanent failures and stops on reauth", async () => {
    const { queue, sent, onReauth } = setup(["drop", "reauth"]);
    queue.enqueue(action("a1"), 0);
    queue.enqueue(action("a2"), 0);
    queue.enqueue(action("a3"), 0);
    await queue.flush();
    expect(sent.map((a) => a.clientActionId)).toEqual(["a1", "a2"]);
    expect(onReauth).toHaveBeenCalledOnce();
    expect(queue.pending().map((a) => a.clientActionId)).toEqual(["a2", "a3"]);
    await queue.flush();
    expect(sent).toHaveLength(2); // blocked until unblock()
    queue.unblock();
    await queue.flush();
    expect(queue.pending()).toHaveLength(0);
  });
});

describe("sendResultFor", () => {
  it.each([
    [200, "ok"],
    [400, "drop"],
    [404, "drop"],
    [409, "drop"],
    [401, "reauth"],
    [502, "retry"],
    [503, "retry"],
  ])("HTTP %i → %s", async (status, expected) => {
    expect(await sendResultFor(new Response("{}", { status }))).toBe(expected);
  });
});
