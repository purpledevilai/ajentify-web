import { cn } from "@/lib/utils";

export const DEFAULT_MIN_HEIGHT = "8rem";

/**
 * The empty, sized box that stands in for the editor until CodeMirror is on the page.
 * `code-editor.tsx` renders it while the editor chunk downloads and
 * `code-editor-impl.tsx` renders it until mount, so the two cannot drift apart
 * and the page does not jump when one hands over to the other.
 */
export function CodeEditorPlaceholder({
  className,
  minHeight = DEFAULT_MIN_HEIGHT,
}: {
  className?: string;
  minHeight?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-input bg-muted/30 font-mono text-sm",
        className
      )}
      style={{ minHeight }}
      aria-hidden
    />
  );
}
