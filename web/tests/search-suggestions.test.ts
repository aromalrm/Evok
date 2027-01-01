import { describe, expect, it } from "vitest";
import { tryAsking } from "@/app/search-view";

describe("search suggestions (D118)", () => {
  it("never repeat a question already under Recent", () => {
    expect(tryAsking([])).toHaveLength(3);
    expect(tryAsking(["  when is my NEXT flight? "])).not.toContain("When is my next flight?");
    expect(tryAsking(["When is my next flight?", "What did legal say about the contract?", "Any invoices due this week?"])).toEqual([]);
  });
});
