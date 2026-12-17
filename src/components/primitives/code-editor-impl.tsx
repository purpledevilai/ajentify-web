"use client";

/**
 * The CodeMirror half of `CodeEditor`. Everything heavy lives here so that it ships in
 * its own chunk: import it only through `./code-editor`, which loads this file with a
 * dynamic `import()` the first time an editor is rendered. A static import of this file
 * from anywhere else puts CodeMirror back into that page's initial JavaScript.
 */
import * as React from "react";
import CodeMirror, {
  EditorView,
  type ReactCodeMirrorProps,
  type ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import { javascript } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import type { CodeEditorProps, CodeLanguage } from "./code-editor";
import {
  CodeEditorPlaceholder,
  DEFAULT_MIN_HEIGHT,
} from "./code-editor-placeholder";

const languageExtension = (lang: CodeLanguage) => {
  switch (lang) {
    case "python":
      return [python()];
    case "json":
      return [json()];
    case "javascript":
      return [javascript()];
    case "typescript":
      return [javascript({ typescript: true })];
    case "markdown":
      return [markdown()];
    case "plain":
    default:
      return [];
  }
};

const defaultBasicSetup: ReactCodeMirrorProps["basicSetup"] = {
  lineNumbers: true,
  foldGutter: true,
  highlightActiveLine: true,
  highlightActiveLineGutter: true,
  bracketMatching: true,
  closeBrackets: true,
  autocompletion: true,
  indentOnInput: true,
  syntaxHighlighting: true,
  searchKeymap: true,
  history: true,
};

export const CodeEditorImpl = React.forwardRef<ReactCodeMirrorRef, CodeEditorProps>(
  (
    {
      value,
      onChange,
      language = "plain",
      readOnly = false,
      minHeight = DEFAULT_MIN_HEIGHT,
      maxHeight,
      className,
      lineWrapping = false,
      basicSetup,
      extensions,
      ...rest
    },
    ref
  ) => {
    const { resolvedTheme } = useTheme();
    const [mounted, setMounted] = React.useState(false);

    React.useEffect(() => {
      setMounted(true);
    }, []);

    const allExtensions = React.useMemo(
      () => [
        ...languageExtension(language),
        ...(lineWrapping ? [EditorView.lineWrapping] : []),
        ...(extensions ?? []),
      ],
      [language, lineWrapping, extensions]
    );

    const mergedBasicSetup = React.useMemo(() => {
      if (typeof basicSetup === "boolean") return basicSetup;
      return { ...defaultBasicSetup, ...(basicSetup ?? {}) };
    }, [basicSetup]);

    if (!mounted) {
      return <CodeEditorPlaceholder className={className} minHeight={minHeight} />;
    }

    return (
      <div
        className={cn(
          "overflow-hidden rounded-md border border-input bg-background text-sm",
          "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-0",
          readOnly && "opacity-90",
          className
        )}
      >
        <CodeMirror
          ref={ref}
          value={value}
          onChange={onChange}
          theme={resolvedTheme === "dark" ? oneDark : "light"}
          extensions={allExtensions}
          basicSetup={mergedBasicSetup}
          readOnly={readOnly}
          editable={!readOnly}
          minHeight={minHeight}
          maxHeight={maxHeight}
          {...rest}
        />
      </div>
    );
  }
);
CodeEditorImpl.displayName = "CodeEditorImpl";
