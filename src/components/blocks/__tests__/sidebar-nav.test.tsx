import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

let pathname = "/app/integrations";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { SidebarNav } from "../sidebar-nav";

describe("SidebarNav", () => {
  it("lists Integrations directly after MCP Connections", () => {
    render(<SidebarNav />);
    const labels = screen.getAllByRole("link").map((a) => a.textContent);
    const mcp = labels.indexOf("MCP Connections");
    expect(mcp).toBeGreaterThan(-1);
    expect(labels[mcp + 1]).toBe("Integrations");
    expect(screen.getByRole("link", { name: "Integrations" })).toHaveAttribute(
      "href",
      "/app/integrations"
    );
  });

  it("has no Documents entry (Filesystems covers it; the pages stay reachable by URL)", () => {
    render(<SidebarNav />);
    expect(screen.queryByRole("link", { name: "Documents" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Filesystems" })).toHaveAttribute("href", "/app/filesystems");
  });

  it("marks Integrations active on the page and on the provider callback", () => {
    const { rerender } = render(<SidebarNav />);
    expect(screen.getByRole("link", { name: "Integrations" }).className).toContain(
      "bg-sidebar-accent text-sidebar-accent-foreground"
    );
    pathname = "/app/integrations/callback";
    rerender(<SidebarNav />);
    expect(screen.getByRole("link", { name: "Integrations" }).className).toContain(
      "bg-sidebar-accent text-sidebar-accent-foreground"
    );
    expect(screen.getByRole("link", { name: "MCP Connections" }).className).not.toContain(
      "bg-sidebar-accent text-sidebar-accent-foreground"
    );
  });
});
