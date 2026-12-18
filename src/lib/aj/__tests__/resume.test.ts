import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  AJ_RESUME_MAX_AGE_MS,
  AJ_RESUME_STORAGE_KEY,
  forgetAjConversation,
  rememberAjConversation,
  setAjResumeSource,
  takeAjResume,
} from "../resume";

/** What the Aj shell would report: a conversation up, the panel open, signed in as u1. */
function chatIs(state: { contextId: string | null; open: boolean; userId?: string | null }) {
  return setAjResumeSource(() => ({ userId: "u1", ...state }));
}

let withdraw: (() => void) | null = null;

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T09:00:00Z"));
});
afterEach(() => {
  withdraw?.();
  withdraw = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("rememberAjConversation / takeAjResume", () => {
  it("gives back the conversation and the open panel after the browser returns", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();

    expect(takeAjResume("u1")).toEqual({ contextId: "ctx_1", open: true });
  });

  it("keeps a conversation whose panel was closed, closed", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: false });
    rememberAjConversation();

    expect(takeAjResume("u1")).toEqual({ contextId: "ctx_1", open: false });
  });

  it("reopens a panel that was open on a new chat, with no conversation to load", () => {
    withdraw = chatIs({ contextId: null, open: true });
    rememberAjConversation();

    expect(takeAjResume("u1")).toEqual({ contextId: null, open: true });
  });

  it("is used once: a later page load starts fresh", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();

    expect(takeAjResume("u1")).not.toBeNull();
    expect(takeAjResume("u1")).toBeNull();
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
  });

  it("remembers nothing when Aj was closed with no conversation", () => {
    withdraw = chatIs({ contextId: null, open: false });
    rememberAjConversation();

    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
    expect(takeAjResume("u1")).toBeNull();
  });

  it("remembers nothing on a page without Aj, and drops what an earlier trip left", () => {
    withdraw = chatIs({ contextId: "ctx_old", open: true });
    rememberAjConversation();
    withdraw();
    withdraw = null;

    // Leaving again from a page where the Aj shell is not mounted.
    rememberAjConversation();
    expect(takeAjResume("u1")).toBeNull();
  });

  it("the newest trip wins over an earlier one that never came back", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();
    withdraw();
    withdraw = chatIs({ contextId: "ctx_2", open: false });
    rememberAjConversation();

    expect(takeAjResume("u1")).toEqual({ contextId: "ctx_2", open: false });
  });

  it("waits as long as a slow sign-in takes, and no longer", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();
    vi.advanceTimersByTime(AJ_RESUME_MAX_AGE_MS);
    expect(takeAjResume("u1")).toEqual({ contextId: "ctx_1", open: true });

    rememberAjConversation();
    vi.advanceTimersByTime(AJ_RESUME_MAX_AGE_MS + 1);
    expect(takeAjResume("u1")).toBeNull();
    // Expired is also cleared, not left for a later load.
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
  });

  it("does not hand one user's conversation to another who signs in in the same tab", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true, userId: "u1" });
    rememberAjConversation();

    expect(takeAjResume("u2")).toBeNull();
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
  });

  it("gives nothing when nobody is signed in on return", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();

    expect(takeAjResume(null)).toBeNull();
  });

  it("forgetAjConversation drops it", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    rememberAjConversation();
    forgetAjConversation();

    expect(takeAjResume("u1")).toBeNull();
  });

  it.each([
    ["not JSON", "{oops"],
    ["null", "null"],
    ["a string", '"ctx_1"'],
    ["without a time", JSON.stringify({ contextId: "ctx_1", open: true, userId: "u1" })],
    ["from the future", JSON.stringify({ contextId: "ctx_1", open: true, userId: "u1", at: Date.parse("2026-12-17T09:00:00Z") })],
    ["a conversation id that is not a string, panel closed", JSON.stringify({ contextId: 7, open: false, userId: "u1", at: Date.parse("2026-12-16T09:00:00Z") })],
  ])("ignores and clears a stored value that is %s", (_name, raw) => {
    sessionStorage.setItem(AJ_RESUME_STORAGE_KEY, raw);

    expect(takeAjResume("u1")).toBeNull();
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
  });

  it("never stops the browser from leaving: storage that throws is swallowed", () => {
    withdraw = chatIs({ contextId: "ctx_1", open: true });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => rememberAjConversation()).not.toThrow();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(takeAjResume("u1")).toBeNull();
  });

  it("a source that throws does not stop the browser from leaving either", () => {
    withdraw = setAjResumeSource(() => {
      throw new Error("store gone");
    });
    expect(() => rememberAjConversation()).not.toThrow();
    expect(takeAjResume("u1")).toBeNull();
  });

  it("withdrawing an old source does not remove the one that replaced it", () => {
    const first = chatIs({ contextId: "ctx_1", open: true });
    withdraw = chatIs({ contextId: "ctx_2", open: true });
    first();

    rememberAjConversation();
    expect(takeAjResume("u1")).toEqual({ contextId: "ctx_2", open: true });
  });
});
