"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"

import { cn } from "@/lib/utils"
import {
  dialogOpenedBesideAjPanel,
  isInAjPanel,
  useDialogsStayBesideAjPanel,
} from "@/lib/aj/panel-inset"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

// Dialogs and the Aj panel
//
// The user reads in the Aj panel what to type into the dialog Aj opened, so
// while the panel is open a dialog stays out of its way. The panel is a
// floating card above the backdrop (`.aj-float` in `globals.css`): the
// backdrop dims the whole dashboard as always, the popup is centred in what
// is left of the viewport beside the card, and the card stays bright and
// usable. `@/lib/aj/panel-inset` says when that applies and where the panel
// is. With the panel closed, on a small screen and outside the dashboard
// every part below renders as it always did.

type DialogOpenChange = NonNullable<DialogPrimitive.Root.Props["onOpenChange"]>
type DialogOpenChangeDetails = Parameters<DialogOpenChange>[1]

interface DialogPlacement {
  /** Rendered inside another dialog. Base UI draws no backdrop for these. */
  nested: boolean
  /** This dialog leaves the Aj panel free. */
  besideAj: boolean
}

const DialogPlacementContext = React.createContext<DialogPlacement | null>(
  null
)

/**
 * Beside the panel a dialog is dismissed from outside by a click on its
 * backdrop or by Escape, as always. Anything else is the user working in the
 * panel: a press that starts or ends there (selecting text and letting go
 * over the backdrop makes the browser report a click on `<body>`), or Escape
 * typed into it.
 */
function isMeantForAjPanel(details: DialogOpenChangeDetails) {
  const target = details.event.target
  if (details.reason === "escape-key") return isInAjPanel(target)
  if (details.reason === "outside-press") {
    return !(
      target instanceof Element &&
      target.closest('[data-slot="dialog-overlay"]')
    )
  }
  return false
}

function Dialog({ modal, onOpenChange, ...props }: DialogPrimitive.Root.Props) {
  const parent = React.useContext(DialogPlacementContext)
  const panelDocked = useDialogsStayBesideAjPanel()
  // A caller that sets `modal` gets exactly the dialog it asked for.
  const besideAj = modal === undefined && panelDocked
  const nested = parent !== null
  const placement = React.useMemo(
    () => ({ nested, besideAj }),
    [nested, besideAj]
  )

  const handleOpenChange: DialogOpenChange = (open, details) => {
    if (!open && isMeantForAjPanel(details)) {
      details.cancel()
      return
    }
    onOpenChange?.(open, details)
  }

  return (
    <DialogPlacementContext.Provider value={placement}>
      <DialogPrimitive.Root
        data-slot="dialog"
        // "trap-focus" is Base UI's modal dialog without the two things that
        // lock the panel out: the invisible viewport-wide backdrop that takes
        // every click, and the scroll lock. Tab still cycles inside the
        // dialog and only a click on its own backdrop dismisses it.
        modal={modal ?? (besideAj ? "trap-focus" : true)}
        onOpenChange={besideAj ? handleOpenChange : onOpenChange}
        {...props}
      />
    </DialogPlacementContext.Provider>
  )
}

/**
 * Mounted with a dialog that is open beside the panel: the dashboard layout
 * makes the page behind the backdrop inert meanwhile.
 */
function DialogCoversPage() {
  React.useLayoutEffect(() => {
    let closed = () => {}
    // One task later: Base UI first notes where focus was, to return it on
    // close, and moves it into the dialog. An inert page has already lost it.
    const timer = window.setTimeout(() => {
      closed = dialogOpenedBesideAjPanel()
    }, 0)
    // In the layout phase, so the page takes focus again before Base UI
    // hands it back.
    return () => {
      window.clearTimeout(timer)
      closed()
    }
  }, [])
  return null
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  const placement = React.useContext(DialogPlacementContext)
  const besideAj = placement?.besideAj ?? false
  // A nested dialog normally has no backdrop of its own; Base UI's invisible
  // one takes the clicks. Beside the panel that one is gone, and without a
  // backdrop a press anywhere, the panel included, would dismiss the dialog.
  // So it gets a clear one: the parent's already dims the page.
  const nestedBesideAj = besideAj && (placement?.nested ?? false)
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      forceRender={nestedBesideAj}
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        nestedBesideAj &&
          "bg-transparent supports-backdrop-filter:backdrop-blur-none",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  const besideAj =
    React.useContext(DialogPlacementContext)?.besideAj ?? false
  const areaRef = React.useRef<HTMLDivElement>(null)
  const wasBesideAj = React.useRef(besideAj)
  React.useEffect(() => {
    // The panel can be closed from inside it while the dialog is open, and
    // focus goes with it. The dialog is modal again from here on, so focus
    // belongs in it rather than on a page the keyboard should not reach.
    if (
      wasBesideAj.current &&
      !besideAj &&
      document.activeElement === document.body
    ) {
      areaRef.current
        ?.querySelector<HTMLElement>('[data-slot="dialog-content"]')
        ?.focus()
    }
    wasBesideAj.current = besideAj
  }, [besideAj])
  return (
    <DialogPortal>
      <DialogOverlay />
      {/* Beside the panel this box is the viewport left of it, less a 1rem
          margin, and `contain` makes it what the fixed popup is placed in:
          `left-1/2`, `w-full` and every percentage a caller passes resolve
          against it, so the popup is centred there and cannot be wider.
          Otherwise it is `contents`: no box, and the popup is placed in the
          viewport as before. */}
      <div
        ref={areaRef}
        data-slot="dialog-area"
        className={
          besideAj
            ? "pointer-events-none fixed inset-y-0 right-[calc(var(--aj-panel-inset,0px)+1rem)] left-4 z-50 contain-layout"
            : "contents"
        }
      >
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          className={cn(
            "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            besideAj && "pointer-events-auto",
            className
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close
              data-slot="dialog-close"
              render={
                <Button
                  variant="ghost"
                  className="absolute top-2 right-2"
                  size="icon-sm"
                />
              }
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Popup>
      </div>
      {besideAj && <DialogCoversPage />}
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
