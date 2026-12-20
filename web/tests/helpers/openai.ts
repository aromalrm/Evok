/** A fake OpenAI API (Responses, transcriptions, embeddings) in front of another fake fetch. */
export type OpenAICall = { path: string; headers: Headers; body: Record<string, unknown> | FormData };

export function withOpenAI(
  next: typeof fetch,
  reply: (call: OpenAICall) => unknown,
  status = 200,
): { fetch: typeof fetch; calls: OpenAICall[] } {
  const calls: OpenAICall[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host === "api.openai.com") {
      const body = init?.body instanceof FormData ? init.body : JSON.parse(String(init?.body));
      const call = { path: url.pathname, headers: new Headers(init?.headers), body };
      calls.push(call);
      let out = reply(call);
      // Embedding calls get valid vectors unless the test answers them itself.
      if (out === undefined && url.pathname === "/v1/embeddings") out = embeddingsReply((call.body as { input: string[] }).input.length);
      return new Response(JSON.stringify(out), { status, headers: { "Content-Type": "application/json" } });
    }
    return next(input, init);
  }) as typeof fetch;
  return { fetch: f, calls };
}

/** A Responses API reply: text (JSON for structured calls), a refusal, or a cut-off response. */
export function responseReply(
  out: unknown,
  opts: { status?: "completed" | "incomplete"; refusal?: boolean; usage?: { input_tokens: number; output_tokens: number } } = {},
) {
  const content = opts.refusal
    ? [{ type: "refusal", refusal: "I can't help with that." }]
    : [{ type: "output_text", text: typeof out === "string" ? out : JSON.stringify(out), annotations: [] }];
  return {
    id: "resp_1",
    object: "response",
    status: opts.status ?? "completed",
    incomplete_details: opts.status === "incomplete" ? { reason: "max_output_tokens" } : null,
    output: [
      { type: "reasoning", id: "rs_1", summary: [] },
      { type: "message", id: "msg_1", role: "assistant", status: "completed", content },
    ],
    usage: opts.usage ?? { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
  };
}

/** An embeddings reply with one 1,024-dimension vector per input. */
export function embeddingsReply(n: number, dims = 1024) {
  return {
    object: "list",
    data: Array.from({ length: n }, (_, i) => ({ object: "embedding", index: i, embedding: Array.from({ length: dims }, (_, j) => ((i + 1) * (j + 1)) % 7 / 7) })),
    model: "text-embedding-3-small",
    usage: { prompt_tokens: 5 * n, total_tokens: 5 * n },
  };
}

export const noNetwork = (async () => {
  throw new Error("unexpected network call");
}) as typeof fetch;
