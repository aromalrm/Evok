import { describe, expect, it } from "vitest";
import { addRecent } from "@/app/search-view";

describe("addRecent (D102)", () => {
  it("puts the newest question first and trims it", () => {
    expect(addRecent(["a", "b"], "  c  ")).toEqual(["c", "a", "b"]);
  });
  it("moves a repeat to the front instead of keeping two, ignoring case", () => {
    expect(addRecent(["When is my flight?", "b"], "when is my flight?")).toEqual(["when is my flight?", "b"]);
  });
  it("keeps at most five", () => {
    expect(addRecent(["1", "2", "3", "4", "5"], "6")).toEqual(["6", "1", "2", "3", "4"]);
  });
});
