import { beforeEach, describe, expect, it } from "vitest";
import {
  COOKIE_KEY,
  cookieChoice,
  saveCookieChoice,
} from "@/lib/cookie-choice";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    clear: () => store.clear(),
  },
});

describe("cookie choice (D94)", () => {
  beforeEach(() => store.clear());
  it("is unset for a new visitor, then remembers accept or reject", () => {
    expect(cookieChoice()).toBeNull();
    saveCookieChoice("rejected");
    expect(cookieChoice()).toBe("rejected");
    saveCookieChoice("accepted");
    expect(cookieChoice()).toBe("accepted");
  });
  it("ignores anything else stored under the key", () => {
    localStorage.setItem(COOKIE_KEY, "maybe");
    expect(cookieChoice()).toBeNull();
  });
});
