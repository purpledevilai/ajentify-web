/**
 * What `CodeEditor` shows when its chunk cannot be fetched (offline, or a deploy replaced
 * the chunk this page was built against): a small inline notice with a way to reload,
 * not a blank box and not a crashed page.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";

// Every `import("./code-editor-impl")` in this file rejects, as a missing chunk does.
vi.mock("../code-editor-impl", () => {
  throw new Error("Failed to load chunk /_next/static/chunks/editor.js");
});

import { CodeEditor } from "../code-editor";

const realLocation = window.location;
const reload = vi.fn();
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  reload.mockClear();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...realLocation, reload },
  });
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  consoleError.mockRestore();
});

describe("CodeEditor when the editor chunk fails to load", () => {
  it("shows the placeholder, then an inline error sized like the editor", async () => {
    const { container } = render(
      <CodeEditor value="x" minHeight="6rem" className="bg-card" />
    );
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The code editor could not be loaded");
    expect(alert).toHaveClass("rounded-md", "border", "border-input", "bg-card");
    expect(alert.style.minHeight).toBe("6rem");
    expect(container.querySelector("[aria-hidden='true']")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    // The cause is logged for whoever is debugging it.
    expect(consoleError).toHaveBeenCalledWith(
      "CodeEditor: the editor chunk failed to load",
      expect.any(Error)
    );
  });

  it("offers a reload, which is the retry that works for a failed chunk", async () => {
    render(<CodeEditor value="x" />);

    const button = await screen.findByRole("button", { name: "Reload page" });
    // Editors sit inside forms; the button must not submit them.
    expect(button).toHaveAttribute("type", "button");
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("leaves a forwarded ref empty and the rest of the page standing", async () => {
    const ref = React.createRef<ReactCodeMirrorRef>();
    render(
      <div>
        <p>Still here</p>
        <CodeEditor ref={ref} value="x" />
      </div>
    );

    await screen.findByRole("alert");
    expect(screen.getByText("Still here")).toBeInTheDocument();
    expect(ref.current).toBeNull();
  });
});
