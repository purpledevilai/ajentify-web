import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { AJ_FLOAT_CLASS, AJ_FLOAT_OUT_MS, useAjFloatPresence } from "../float-presence";
import { AJ_FLOAT_LEAVING_CLASS } from "../panel-inset";

/** A wide screen without reduced motion, unless a test says otherwise. */
function stubMedia({ wide = true, reducedMotion = false } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width") ? wide : query.includes("reduced-motion") ? reducedMotion : false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  stubMedia();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useAjFloatPresence", () => {
  it("shows the panel as soon as it is opened", () => {
    const { result, rerender } = renderHook(({ open }) => useAjFloatPresence(open), {
      initialProps: { open: false },
    });
    expect(result.current).toEqual({ present: false, leaving: false });

    rerender({ open: true });
    expect(result.current).toEqual({ present: true, leaving: false });
  });

  it("keeps a closed panel there, marked leaving, for as long as it takes to float out", () => {
    const { result, rerender } = renderHook(({ open }) => useAjFloatPresence(open), {
      initialProps: { open: true },
    });

    rerender({ open: false });
    expect(result.current).toEqual({ present: true, leaving: true });

    act(() => {
      vi.advanceTimersByTime(AJ_FLOAT_OUT_MS - 1);
    });
    expect(result.current.present).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toEqual({ present: false, leaving: false });
  });

  it("a panel reopened while it floats out stays, and is not removed afterwards", () => {
    const { result, rerender } = renderHook(({ open }) => useAjFloatPresence(open), {
      initialProps: { open: true },
    });
    rerender({ open: false });
    act(() => {
      vi.advanceTimersByTime(AJ_FLOAT_OUT_MS / 2);
    });

    rerender({ open: true });
    expect(result.current).toEqual({ present: true, leaving: false });

    act(() => {
      vi.advanceTimersByTime(AJ_FLOAT_OUT_MS * 2);
    });
    expect(result.current).toEqual({ present: true, leaving: false });
  });

  it.each([
    ["on a small screen, where the panel is the sheet with its own exit", { wide: false }],
    ["with reduced motion", { reducedMotion: true }],
  ])("does not hold the panel back %s", (_name, media) => {
    stubMedia(media);
    const { result, rerender } = renderHook(({ open }) => useAjFloatPresence(open), {
      initialProps: { open: true },
    });

    rerender({ open: false });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current).toEqual({ present: false, leaving: false });
  });
});

describe("the floating panel's styles", () => {
  // The class names and the time to float out are agreed between the shell,
  // the measurement and the stylesheet. Nothing else fails when one changes.
  const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

  it("style the classes the shell puts on the panel, strongly enough to beat the chat package's own rule", () => {
    expect(css).toContain(`.aj-panel-host > .aj-panel-chat.${AJ_FLOAT_CLASS} {`);
    expect(css).toContain(`.aj-panel-host > .aj-panel-chat.${AJ_FLOAT_CLASS}.${AJ_FLOAT_LEAVING_CLASS} {`);
  });

  it("take the panel out of the flow and layer it by the variable the measurement sets", () => {
    const rule = css.slice(css.indexOf(`.aj-panel-host > .aj-panel-chat.${AJ_FLOAT_CLASS} {`));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toContain("position: fixed;");
    expect(body).toContain("right: var(--aj-float-gap);");
    expect(body).toContain("z-index: var(--aj-panel-layer, 40);");
  });

  it("float out in the time the shell waits before removing the panel", () => {
    expect(css).toContain(`animation: aj-float-out ${AJ_FLOAT_OUT_MS}ms`);
  });

  it("are not inside a cascade layer, where the package's unlayered stylesheet would win", () => {
    const before = css
      .slice(0, css.indexOf(`.aj-panel-host > .aj-panel-chat.${AJ_FLOAT_CLASS} {`))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    // Every block opened before the rule is closed again: it sits at the top level.
    expect(before).toContain("@layer utilities {");
    expect((before.match(/\{/g) ?? []).length).toBe((before.match(/\}/g) ?? []).length);
  });

  it("no longer cut the dialog backdrop out around the panel", () => {
    expect(css).not.toContain("clip-path");
  });
});
