/**
 * `CodeEditor` loads CodeMirror with a dynamic `import()` on first render. These tests run
 * the real implementation (nothing is mocked) so they cover the whole hand-over: the
 * placeholder, the editor that replaces it, and the ref reaching the CodeMirror instance.
 * The failure path lives in `code-editor-load-error.test.tsx`.
 */
import * as React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { render, waitFor } from "@testing-library/react";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { CodeEditor } from "../code-editor";

// jsdom has no layout engine. CodeMirror's measuring pass asks a Range for its boxes and
// logs a TypeError when the method is missing, so answer with "no boxes".
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

// The first import of CodeMirror in a cold test worker can take a few seconds.
const LOAD_TIMEOUT = { timeout: 15_000 };

describe("CodeEditor", { timeout: 20_000 }, () => {
  // Keep this test first: only the first render in this file sees the chunk still loading.
  it("shows the sized placeholder first, then the editor in its place", async () => {
    const { container } = render(
      <CodeEditor value="print(1)" language="python" minHeight="10rem" className="bg-card" />
    );

    const placeholder = container.firstElementChild as HTMLElement;
    expect(placeholder).toHaveAttribute("aria-hidden", "true");
    // The caller's background replaces the default one, as it does on the editor itself.
    expect(placeholder.className).toBe("rounded-md border border-input font-mono text-sm bg-card");
    expect(placeholder.style.minHeight).toBe("10rem");
    expect(container.querySelector(".cm-editor")).toBeNull();

    await waitFor(
      () => expect(container.querySelector(".cm-editor")).not.toBeNull(),
      LOAD_TIMEOUT
    );
    expect(container.querySelector("[aria-hidden='true'].font-mono")).toBeNull();
    expect(container.querySelector(".cm-content")).toHaveTextContent("print(1)");
    // One wrapper box, carrying the caller's className, exactly as before the split.
    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild).toHaveClass("overflow-hidden", "bg-card");
  });

  it("renders the placeholder on the server, 8rem tall unless told otherwise", () => {
    // Loaded or not, server HTML is the empty box: the editor only appears after mount.
    const html = renderToString(<CodeEditor value="print(1)" language="python" />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("min-height:8rem");
    expect(html).not.toContain("cm-editor");
  });

  it("forwards the ref to the CodeMirror instance", async () => {
    const ref = React.createRef<ReactCodeMirrorRef>();
    const onChange = vi.fn();
    render(<CodeEditor ref={ref} value={'{"a":1}'} language="json" onChange={onChange} />);

    await waitFor(() => expect(ref.current?.view).toBeDefined(), LOAD_TIMEOUT);
    const view = ref.current!.view!;
    expect(view.state.doc.toString()).toBe('{"a":1}');
    expect(ref.current!.editor).toBeInstanceOf(HTMLElement);

    // Driving the editor through the ref reaches the caller's onChange: it is the live view.
    React.act(() => {
      view.dispatch({ changes: { from: 0, insert: " " } });
    });
    expect(onChange).toHaveBeenCalledWith(' {"a":1}', expect.anything());
  });

  it("supports callback refs and clears them on unmount", async () => {
    const seen: Array<ReactCodeMirrorRef | null> = [];
    const { unmount } = render(<CodeEditor ref={(r) => void seen.push(r)} value="x" />);

    await waitFor(() => expect(seen.some((r) => r?.view)).toBe(true), LOAD_TIMEOUT);
    unmount();
    expect(seen.at(-1)).toBeNull();
  });

  it("keeps CodeMirror out of the wrapper's static imports", () => {
    // A static import here would put CodeMirror back into the initial JavaScript of every
    // page that uses the editor, and nothing else in the test suite would notice.
    const source = readFileSync(resolve(__dirname, "../code-editor.tsx"), "utf8");
    const runtimeImports = [
      ...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gm),
    ].map((m) => m[1]);

    expect(runtimeImports).toContain("react");
    expect(runtimeImports.filter((s) => /codemirror|code-editor-impl/.test(s))).toEqual([]);
    expect(source).toContain('import("./code-editor-impl")');

    const placeholderSource = readFileSync(
      resolve(__dirname, "../code-editor-placeholder.tsx"),
      "utf8"
    );
    expect(placeholderSource).not.toMatch(/codemirror|code-editor-impl"/);
  });
});
