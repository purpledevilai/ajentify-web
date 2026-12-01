import Image from "next/image";
import { Blocks, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import { INTEGRATION_TYPE_LOGOS } from "@/lib/integrations/display";

/** Neutral stand-ins for types we have no official product mark for. */
const FALLBACK_ICONS: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  outlook: Mail,
};

/**
 * Product mark for an integration type, in the same tile the MCP quick-add
 * cards use. Decorative: the label always sits next to it.
 */
export function IntegrationLogo({
  type,
  className,
}: {
  type: string;
  className?: string;
}) {
  const logo = INTEGRATION_TYPE_LOGOS[type];
  const Icon = FALLBACK_ICONS[type] ?? Blocks;
  return (
    <span
      className={cn(
        "bg-card ring-border flex size-9 shrink-0 items-center justify-center rounded-md ring-1",
        className
      )}
    >
      {logo ? (
        <Image
          src={logo}
          alt=""
          width={20}
          height={20}
          className="size-5 object-contain"
          unoptimized
        />
      ) : (
        <Icon className="text-muted-foreground size-5" aria-hidden="true" />
      )}
    </span>
  );
}
