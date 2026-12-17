import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { ChatComposer, type ChatComposerVoice } from "../chat-composer";

/** What `useVoiceCall()` hands the composer, in a given state. */
function voice(over: Partial<ChatComposerVoice> = {}): ChatComposerVoice {
  return {
    supported: true,
    available: true,
    status: "idle",
    isMuted: false,
    start: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
    toggleMute: vi.fn(),
    ...over,
  };
}

const box = () => screen.getByRole("textbox", { name: "Message" });
const sendButton = () => screen.getByRole("button", { name: "Send message" });
const callButton = () => screen.queryByRole("button", { name: "Start voice call" });
const callBar = () => screen.queryByRole("group", { name: "Voice call" });

describe("ChatComposer — without voice", () => {
  it("has no call button and no call bar", () => {
    render(<ChatComposer onSend={vi.fn()} />);
    expect(callButton()).toBeNull();
    expect(callBar()).toBeNull();
    expect(sendButton()).toBeDisabled();
  });
});

describe("ChatComposer — voice idle", () => {
  it("shows the call button beside send and starts a call with it", () => {
    const v = voice();
    render(<ChatComposer onSend={vi.fn()} voice={v} />);

    expect(callBar()).toBeNull();
    const call = callButton()!;
    expect(call).toBeEnabled();
    fireEvent.click(call);
    expect(v.start).toHaveBeenCalledTimes(1);
    expect(v.end).not.toHaveBeenCalled();
  });

  it("disables the call button when no call can start", () => {
    const v = voice({ available: false });
    render(<ChatComposer onSend={vi.fn()} voice={v} />);

    expect(callButton()).toBeDisabled();
    fireEvent.click(callButton()!);
    expect(v.start).not.toHaveBeenCalled();
  });

  it("says why on the disabled button when this browser cannot make a call", () => {
    render(<ChatComposer onSend={vi.fn()} voice={voice({ supported: false, available: false })} />);
    expect(callButton()).toBeDisabled();
    expect(callButton()).toHaveAttribute("title", "This browser can't make voice calls");
  });

  it("disables the call button while the composer is blocked (no agent picked, still opening)", () => {
    const v = voice({ available: true });
    render(<ChatComposer onSend={vi.fn()} voice={v} disabled />);
    expect(callButton()).toBeDisabled();
  });

  it("keeps sending text as before, with the stop button when the agent is answering", () => {
    const onSend = vi.fn();
    const onCancel = vi.fn();
    render(
      <ChatComposer onSend={onSend} voice={voice({ available: false })} canCancel onCancel={onCancel} />
    );

    fireEvent.change(box(), { target: { value: "hello" } });
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith("hello");
    fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("ChatComposer — call connecting", () => {
  it("says Connecting…, offers hang-up, and has mute disabled", () => {
    const v = voice({ status: "connecting", available: false });
    // The page blocks the send while a call connects.
    render(<ChatComposer onSend={vi.fn()} voice={v} disabled />);

    const bar = callBar()!;
    expect(within(bar).getByRole("status")).toHaveTextContent("Connecting…");
    expect(callButton()).toBeNull();
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeDisabled();

    const end = screen.getByRole("button", { name: "End voice call" });
    expect(end).toBeEnabled();
    fireEvent.click(end);
    expect(v.end).toHaveBeenCalledTimes(1);
  });

  it("keeps the text box usable and what was typed, without sending it", () => {
    const onSend = vi.fn();
    render(
      <ChatComposer
        onSend={onSend}
        voice={voice({ status: "connecting", available: false })}
        disabled
      />
    );

    expect(box()).not.toBeDisabled();
    fireEvent.change(box(), { target: { value: "one moment" } });
    expect(sendButton()).toBeDisabled();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box()).toHaveValue("one moment");
  });
});

describe("ChatComposer — on a call", () => {
  it("says On call, with mute and end", () => {
    const v = voice({ status: "active", available: false });
    render(<ChatComposer onSend={vi.fn()} voice={v} />);

    expect(within(callBar()!).getByRole("status")).toHaveTextContent("On call");
    expect(callButton()).toBeNull();

    const mute = screen.getByRole("button", { name: "Mute microphone" });
    expect(mute).toBeEnabled();
    expect(mute).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(mute);
    expect(v.toggleMute).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));
    expect(v.end).toHaveBeenCalledTimes(1);
    expect(v.start).not.toHaveBeenCalled();
  });

  it("shows a muted microphone as such and offers to unmute", () => {
    const v = voice({ status: "active", available: false, isMuted: true });
    render(<ChatComposer onSend={vi.fn()} voice={v} />);

    expect(screen.queryByRole("button", { name: "Mute microphone" })).toBeNull();
    const unmute = screen.getByRole("button", { name: "Unmute microphone" });
    expect(unmute).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(unmute);
    expect(v.toggleMute).toHaveBeenCalledTimes(1);
  });

  it("typing during a call still sends, by button and by Enter", () => {
    const onSend = vi.fn();
    render(<ChatComposer onSend={onSend} voice={voice({ status: "active", available: false })} />);

    fireEvent.change(box(), { target: { value: "My order number is 42" } });
    expect(sendButton()).toBeEnabled();
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith("My order number is 42");
    expect(box()).toHaveValue("");

    fireEvent.change(box(), { target: { value: "and one more thing" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenLastCalledWith("and one more thing");
    expect(onSend).toHaveBeenCalledTimes(2);
    // Still on the call.
    expect(callBar()).not.toBeNull();
  });

  it("has no stop button (there is nothing to stop during a call)", () => {
    render(<ChatComposer onSend={vi.fn()} voice={voice({ status: "active", available: false })} />);
    expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull();
  });
});

describe("ChatComposer — call ending", () => {
  it("says Ending call… with both call buttons disabled", () => {
    const v = voice({ status: "ending", available: false });
    render(<ChatComposer onSend={vi.fn()} voice={v} disabled />);

    expect(within(callBar()!).getByRole("status")).toHaveTextContent("Ending call…");
    expect(screen.getByRole("button", { name: "End voice call" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeDisabled();
    expect(callButton()).toBeNull();
  });
});
