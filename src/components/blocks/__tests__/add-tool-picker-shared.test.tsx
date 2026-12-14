import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import {
  ADD_TOOL_TAB_IDS,
  ToolPickerList,
  toggleAllAttached,
  toolsForTab,
  useAddToolPickerData,
} from "@/components/blocks/add-tool-picker-shared";
import type { DefaultToolCategory } from "@/lib/constants/default-tool-categories";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import type { ApiDefaultTool } from "@/types/api";

function defaultTool(tool_id: string, category: string): ApiDefaultTool {
  return { tool_id, name: tool_id, description: `${tool_id} tool`, parameters: {}, category };
}

const SHEETS = ["get_spreadsheet", "get_sheet_values", "append_sheet_rows"];

function renderList(attachedIds: string[], query = "") {
  const onChangeAttached = vi.fn();
  const defaultByCategory = new Map<DefaultToolCategory, ApiDefaultTool[]>([
    ["Google Sheets", SHEETS.map((id) => defaultTool(id, "Google Sheets"))],
  ]);
  render(
    <ToolPickerList
      tabId="Google Sheets"
      query={query}
      attachedIds={attachedIds}
      onChangeAttached={onChangeAttached}
      customToolsCount={0}
      customPickerTools={[]}
      defaultByCategory={defaultByCategory}
    />
  );
  return onChangeAttached;
}

describe("toggleAllAttached", () => {
  it("adds only the missing tools and keeps the rest of the selection", () => {
    const onChange = vi.fn();
    toggleAllAttached(["get_time", "b"], ["a", "b", "c"], onChange);
    expect(onChange).toHaveBeenCalledWith(["get_time", "b", "a", "c"]);
  });

  it("removes the group when every tool in it is attached", () => {
    const onChange = vi.fn();
    toggleAllAttached(["get_time", "a", "b"], ["a", "b"], onChange);
    expect(onChange).toHaveBeenCalledWith(["get_time"]);
  });
});

describe("ToolPickerList add all", () => {
  it("adds every tool in the category, leaving tools from other categories attached", () => {
    const onChange = renderList(["get_time", "get_spreadsheet"]);
    expect(screen.getByText("1 of 3 added")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add all" }));
    expect(onChange).toHaveBeenCalledWith([
      "get_time",
      "get_spreadsheet",
      "get_sheet_values",
      "append_sheet_rows",
    ]);
  });

  it("offers Remove all once the whole category is attached", () => {
    const onChange = renderList(["get_time", ...SHEETS]);
    expect(screen.getByText("3 of 3 added")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove all" }));
    expect(onChange).toHaveBeenCalledWith(["get_time"]);
  });

  it("only acts on the tools the search is showing", () => {
    const onChange = renderList([], "values");
    expect(screen.getByText("0 of 1 added")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add all" }));
    expect(onChange).toHaveBeenCalledWith(["get_sheet_values"]);
  });
});

describe("useAddToolPickerData with a category the picker does not list", () => {
  afterEach(() => {
    useDefaultToolsStore.getState().reset();
  });

  // What an API that has not dropped the Events and Memory tools yet (or one
  // that has gained a category this build does not know) returns.
  const FROM_API = [
    defaultTool("get_time", "Utility"),
    defaultTool("pass_event", "Events"),
    defaultTool("read_memory", "Memory"),
    defaultTool("open_memory_window", "Memory"),
    defaultTool("brand_new_tool", "Brand New"),
    defaultTool("list_folder", "Filesystem"),
  ];

  it("has no tab for it and leaves its tools out, without failing", () => {
    useDefaultToolsStore.setState({ data: FROM_API, loaded: true });

    const { result } = renderHook(() => useAddToolPickerData());
    const { defaultByCategory, customPickerTools } = result.current;

    const tabs: readonly string[] = ADD_TOOL_TAB_IDS;
    expect(tabs).not.toContain("Events");
    expect(tabs).not.toContain("Memory");
    expect(tabs).not.toContain("Brand New");

    expect([...defaultByCategory.keys()]).toEqual(ADD_TOOL_TAB_IDS.slice(1));
    const offered = ADD_TOOL_TAB_IDS.flatMap((tabId) =>
      toolsForTab(tabId, customPickerTools, defaultByCategory).map((t) => t.tool_id)
    );
    expect(offered).toEqual(["get_time", "list_folder"]);
  });
});
