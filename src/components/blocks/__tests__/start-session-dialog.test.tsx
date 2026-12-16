import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

// CodeMirror needs layout jsdom does not have; the JSON field is not under test.
vi.mock("@/components/primitives/code-editor", () => ({ CodeEditor: () => null }));

import { StartSessionDialog } from "../start-session-dialog";

describe("StartSessionDialog", () => {
  it.each([
    ["chat", "Start chat"],
    ["voice", "Start voice call"],
  ] as const)("is titled by the kind it is given: %s", (kind, title) => {
    const onStart = vi.fn();
    render(
      <StartSessionDialog
        open
        onOpenChange={vi.fn()}
        kind={kind}
        usesPromptArgs={false}
        promptArgNames={[]}
        onStart={onStart}
      />
    );

    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: title }));
    expect(onStart).toHaveBeenCalledWith({ promptArgs: {}, userDefined: {} });
  });

  it("asks for the prompt arguments whichever kind it starts", () => {
    const onStart = vi.fn();
    render(
      <StartSessionDialog
        open
        onOpenChange={vi.fn()}
        kind="voice"
        usesPromptArgs
        promptArgNames={["customer"]}
        onStart={onStart}
      />
    );

    fireEvent.change(screen.getByLabelText("customer"), { target: { value: "Ada" } });
    fireEvent.click(screen.getByRole("button", { name: "Start voice call" }));
    expect(onStart).toHaveBeenCalledWith({ promptArgs: { customer: "Ada" }, userDefined: {} });
  });
});
