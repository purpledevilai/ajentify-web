"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic, MicOff, Phone, PhoneOff, Square } from "lucide-react";
import type { UseVoiceCallResult } from "@ajentify/chat";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MAX_HEIGHT_PX = 220;

/** What the composer needs of `useVoiceCall()` (`@ajentify/chat`). */
export type ChatComposerVoice = Pick<
  UseVoiceCallResult,
  "supported" | "available" | "status" | "isMuted" | "start" | "end" | "toggleMute"
>;

export interface ChatComposerProps {
  onSend: (text: string) => void | Promise<void>;
  /** Send is blocked (no agent picked, still connecting, …). A call cannot start either. */
  disabled?: boolean;
  /** Show the stop button and route its click to `onCancel`. */
  canCancel?: boolean;
  isCancelling?: boolean;
  onCancel?: () => void;
  /**
   * The page's `useVoiceCall()`. With it the composer has a call button and,
   * during a call, the call's state with mute and hang-up; the text box and
   * send keep working (what is typed goes to the agent on the call). Leave
   * it out where voice calls are not offered.
   */
  voice?: ChatComposerVoice;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}

const CALL_STATUS_LABEL: Record<Exclude<ChatComposerVoice["status"], "idle">, string> = {
  connecting: "Connecting…",
  active: "On call",
  ending: "Ending call…",
};

/**
 * Docked composer. Enter sends, Shift+Enter inserts a newline. The textarea
 * grows with its content up to `MAX_HEIGHT_PX`, then scrolls.
 */
export function ChatComposer({
  onSend,
  disabled = false,
  canCancel = false,
  isCancelling = false,
  onCancel,
  voice,
  placeholder = "Message…",
  autoFocus,
  className,
}: ChatComposerProps) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT_PX ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    resize();
  }, [value, resize]);

  const submit = useCallback(() => {
    const text = value.trim();
    if (!text || disabled) return;
    setValue("");
    void onSend(text);
    // Keep focus so the user can keep typing while the agent answers.
    requestAnimationFrame(() => ref.current?.focus());
  }, [value, disabled, onSend]);

  const canSend = value.trim().length > 0 && !disabled;
  const callStatus = voice?.status ?? "idle";

  return (
    <div
      className={cn(
        "bg-card border-border focus-within:border-ring focus-within:ring-ring/30 flex flex-col rounded-2xl border p-2 pl-4 shadow-xs transition-[border-color,box-shadow] focus-within:ring-3",
        className
      )}
    >
      {voice && callStatus !== "idle" && (
        <div
          role="group"
          aria-label="Voice call"
          className="border-border mb-1 flex items-center gap-1 border-b pb-2"
        >
          <span
            role="status"
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 text-sm",
              callStatus === "active" ? "text-foreground" : "text-muted-foreground"
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                callStatus === "active" ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
              )}
            />
            <span className="truncate">{CALL_STATUS_LABEL[callStatus]}</span>
          </span>
          <Button
            type="button"
            variant={voice.isMuted ? "secondary" : "ghost"}
            size="icon"
            className="rounded-full"
            aria-label={voice.isMuted ? "Unmute microphone" : "Mute microphone"}
            aria-pressed={voice.isMuted}
            title={voice.isMuted ? "Unmute microphone" : "Mute microphone"}
            onClick={voice.toggleMute}
            disabled={callStatus !== "active"}
          >
            {voice.isMuted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="rounded-full"
            aria-label="End voice call"
            title="End voice call"
            onClick={() => void voice.end()}
            disabled={callStatus === "ending"}
          >
            <PhoneOff className="size-4" />
            End call
          </Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          ref={ref}
          rows={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          aria-label="Message"
          className="max-h-[220px] min-h-0 flex-1 resize-none border-0 bg-transparent px-0 py-2 text-base shadow-none focus-visible:ring-0 focus-visible:border-transparent md:text-sm dark:bg-transparent"
        />
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          {voice && callStatus === "idle" && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-label="Start voice call"
              title={
                voice.supported
                  ? "Start voice call"
                  : "This browser can't make voice calls"
              }
              onClick={() => void voice.start()}
              disabled={!voice.available || disabled}
            >
              <Phone className="size-4" />
            </Button>
          )}
          {canCancel && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-label="Stop generating"
              onClick={onCancel}
              disabled={isCancelling}
            >
              {isCancelling ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Square className="size-3.5 fill-current" />
              )}
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            className="rounded-full"
            aria-label="Send message"
            onClick={submit}
            disabled={!canSend}
          >
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
