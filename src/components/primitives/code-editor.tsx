"use client";

/**
 * `CodeEditor` is the public face of the code editor. CodeMirror itself (about 660 KB of
 * JavaScript) lives in `./code-editor-impl` and is fetched with a dynamic `import()` the
 * first time an editor is rendered, so pages that only might show an editor (a dialog
 * that starts closed) do not download it up front.
 *
 * Keep this file free of runtime imports from `@uiw/react-codemirror`, `@codemirror/*`
 * and `./code-editor-impl`: a single static one puts CodeMirror back into the initial
 * JavaScript of every page that uses the editor. `import type` is erased and is fine.
 */
import * as React from "react";
import type {
  ReactCodeMirrorProps,
  ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { Button } from "@/components/primitives/button";
import { cn } from "@/lib/utils";
import {
  CodeEditorPlaceholder,
  DEFAULT_MIN_HEIGHT,
} from "./code-editor-placeholder";

export type CodeLanguage =
  | "python"
  | "json"
  | "javascript"
  | "typescript"
  | "markdown"
  | "plain";

export interface CodeEditorProps
  extends Omit<
    ReactCodeMirrorProps,
    "value" | "onChange" | "extensions" | "theme" | "basicSetup"
  > {
  value: string;
  onChange?: (value: string) => void;
  language?: CodeLanguage;
  readOnly?: boolean;
  minHeight?: string;
  maxHeight?: string;
  className?: string;
  /** When true, long lines wrap instead of horizontally scrolling.
   *  Defaults to false — matches the VS Code / typical IDE behaviour. */
  lineWrapping?: boolean;
  /** Override or extend the default basicSetup. */
  basicSetup?: ReactCodeMirrorProps["basicSetup"];
  /** Additional CodeMirror extensions appended after the language pack. */
  extensions?: ReactCodeMirrorProps["extensions"];
}

type EditorComponent = React.ComponentType<
  CodeEditorProps & React.RefAttributes<ReactCodeMirrorRef>
>;

/**
 * Stands in for the editor when its chunk cannot be fetched (offline, or a deploy
 * replaced the chunk this page was built against). The way out it offers is a page
 * reload, not an in-place retry: Turbopack's runtime remembers a failed chunk for the
 * life of the page, so a second `import()` returns the same failure without touching
 * the network (seen in a browser on Next 16.2.6, with the chunk reachable again).
 */
function CodeEditorLoadError({
  className,
  minHeight = DEFAULT_MIN_HEIGHT,
}: CodeEditorProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-md border border-input bg-muted/30 px-3 py-2 text-center text-sm",
        className
      )}
      style={{ minHeight }}
    >
      <p className="text-muted-foreground">
        The code editor could not be loaded. Check your connection, then reload
        the page.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => window.location.reload()}
      >
        Reload page
      </Button>
    </div>
  );
}

const LazyCodeEditor = React.lazy<EditorComponent>(() =>
  import("./code-editor-impl").then(
    (mod) => ({ default: mod.CodeEditorImpl }),
    (error: unknown) => {
      console.error("CodeEditor: the editor chunk failed to load", error);
      return { default: CodeEditorLoadError };
    }
  )
);

export const CodeEditor = React.forwardRef<ReactCodeMirrorRef, CodeEditorProps>(
  (props, ref) => (
    <React.Suspense
      fallback={
        <CodeEditorPlaceholder
          className={props.className}
          minHeight={props.minHeight}
        />
      }
    >
      <LazyCodeEditor ref={ref} {...props} />
    </React.Suspense>
  )
);
CodeEditor.displayName = "CodeEditor";
