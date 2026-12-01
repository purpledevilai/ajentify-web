"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Wrench, Plug, Blocks, Layers, FileText, FileJson2, FolderTree, KeyRound, BarChart3, MessagesSquare, MessageSquare, Webhook, CreditCard, Building2, Phone } from "lucide-react";
import { Logo } from "@/components/primitives/logo";
import { cn } from "@/lib/utils";

const items: Array<{
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { href: "/app/chat", label: "Chat", icon: MessageSquare },
  { href: "/app/agents", label: "Agents", icon: Bot },
  { href: "/app/tools", label: "Tools", icon: Wrench },
  { href: "/app/mcp-connections", label: "MCP Connections", icon: Plug },
  { href: "/app/integrations", label: "Integrations", icon: Blocks },
  { href: "/app/documents", label: "Documents", icon: FileJson2 },
  { href: "/app/filesystems", label: "Filesystems", icon: FolderTree },
  { href: "/app/phone-numbers", label: "Phone Numbers", icon: Phone },
  { href: "/app/stages", label: "Stages", icon: Layers },
  { href: "/app/contexts", label: "Contexts", icon: MessagesSquare },
  { href: "/app/api-keys", label: "API Keys", icon: KeyRound },
  { href: "/app/webhooks", label: "Webhooks", icon: Webhook },
  { href: "/app/usage", label: "Usage", icon: BarChart3 },
  { href: "/app/billing", label: "Billing", icon: CreditCard },
  { href: "/app/organization", label: "Organization", icon: Building2 },
  { href: "/docs", label: "Docs", icon: FileText },
];

export function SidebarNav({
  className,
  onNavigate,
}: {
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <aside
      className={cn(
        "bg-sidebar border-sidebar-border flex w-60 flex-col gap-2 border-r p-4",
        className
      )}
    >
      <Link
        href="/app"
        onClick={onNavigate}
        className="mb-4 inline-flex items-center gap-2"
      >
        <Logo withWordmark />
      </Link>
      <nav className="flex flex-col gap-1">
        {items.map(({ href, label, icon: Icon }) => {
          // Segment-aware: `/app/chat` must not light up `/app/chatter`.
          const active =
            pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <Icon className="size-4" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
