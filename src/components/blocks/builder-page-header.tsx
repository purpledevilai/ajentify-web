"use client";

import type { ReactNode, RefObject } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/primitives/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface BuilderPageHeaderProps {
  onBack: () => void;
  name: string;
  onNameChange: (value: string) => void;
  namePlaceholder: string;
  nameAriaLabel: string;
  nameInputRef?: RefObject<HTMLInputElement | null>;
  nameClassName?: string;
  description: string;
  onDescriptionChange: (value: string) => void;
  descriptionPlaceholder: string;
  descriptionAriaLabel: string;
  dirty: boolean;
  saving: boolean;
  onDiscard: () => void;
  onSave: () => void | Promise<void>;
  /** Optional actions rendered before the Unsaved badge / Discard / Save.
   *  They sit inside the `builder-header` container, so size them with its
   *  container variants (`@md/builder-header:…`), not viewport ones. */
  extraActions?: ReactNode;
  /** Optional line under the description (an id, a badge), aligned with it. */
  meta?: ReactNode;
}

/**
 * The layout follows the width of the header itself, not of the window: the
 * Aj panel takes room beside the page, so a wide window can still leave this
 * header a narrow column. Below `@4xl` (56rem) the back button and the
 * actions share a toolbar row and the name and description get the full
 * width underneath; from `@4xl` up they sit side by side.
 */
export function BuilderPageHeader({
  onBack,
  name,
  onNameChange,
  namePlaceholder,
  nameAriaLabel,
  nameInputRef,
  nameClassName,
  description,
  onDescriptionChange,
  descriptionPlaceholder,
  descriptionAriaLabel,
  dirty,
  saving,
  onDiscard,
  onSave,
  extraActions,
  meta,
}: BuilderPageHeaderProps) {
  return (
    <div className="@container/builder-header">
      <div
        className={cn(
          "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1",
          "@4xl/builder-header:grid-cols-[auto_minmax(0,1fr)_auto] @4xl/builder-header:items-start @4xl/builder-header:gap-x-4"
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          className="col-start-1 row-start-1 shrink-0 @4xl/builder-header:mt-1 @4xl/builder-header:-mr-2"
          onClick={onBack}
          aria-label="Back"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <div className="col-span-2 row-start-2 min-w-0 @4xl/builder-header:col-span-1 @4xl/builder-header:col-start-2 @4xl/builder-header:row-start-1">
          <input
            ref={nameInputRef}
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={namePlaceholder}
            aria-label={nameAriaLabel}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className={cn(
              "w-full rounded-md bg-transparent px-2 py-1 text-xl font-semibold tracking-tight text-ellipsis outline-none @4xl/builder-header:text-2xl",
              "placeholder:text-muted-foreground/60",
              "hover:bg-muted/60 focus:bg-muted/60",
              "focus-visible:ring-ring/40 focus-visible:ring-2",
              "-ml-2 transition-colors",
              nameClassName
            )}
          />
          <textarea
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            placeholder={descriptionPlaceholder}
            aria-label={descriptionAriaLabel}
            rows={1}
            className={cn(
              "text-muted-foreground field-sizing-content mt-0.5 block w-full resize-none rounded-md bg-transparent px-2 py-1 text-sm outline-none",
              "placeholder:text-muted-foreground/60",
              "hover:bg-muted/60 focus:bg-muted/60",
              "focus-visible:ring-ring/40 focus-visible:ring-2",
              "-ml-2 transition-colors"
            )}
          />
          {meta && <div className="mt-1">{meta}</div>}
        </div>
        <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5 @md/builder-header:gap-2 @4xl/builder-header:col-start-3 @4xl/builder-header:pt-1">
          {extraActions}
          {dirty && (
            <Badge
              variant="secondary"
              className="hidden @xl/builder-header:inline-flex"
            >
              Unsaved changes
            </Badge>
          )}
          <Button
            variant="ghost"
            onClick={onDiscard}
            disabled={!dirty || saving}
            size="sm"
            className="@md/builder-header:h-9 @md/builder-header:px-4"
          >
            Discard
          </Button>
          <Button
            variant="gradient"
            onClick={onSave}
            disabled={!dirty || saving}
            size="sm"
            className="@md/builder-header:h-9 @md/builder-header:px-4"
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}
