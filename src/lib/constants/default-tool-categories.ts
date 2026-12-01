/**
 * Display order and UI copy for built-in tool categories. Keys match the
 * category names returned by `/default-tools` (see `ToolRegistry.py`).
 */
export const DEFAULT_TOOL_CATEGORY_ORDER = [
  "Events",
  "Utility",
  "Agents",
  "Agent Management",
  "Communication",
  "Memory",
  "Filesystem",
  "Web Search",
  "Data Window",
  "Gmail",
  "Google Calendar",
  "Google Sheets",
  "Google Docs",
  "Google Drive",
  "Outlook",
  "Google Maps",
  "Web Chat",
] as const;

export type DefaultToolCategory =
  (typeof DEFAULT_TOOL_CATEGORY_ORDER)[number];

export const CUSTOM_TOOLS_TAB = "custom" as const;

export interface ToolCategoryCopy {
  /** Short heading shown above the body copy. Defaults to the tab label. */
  title?: string;
  /** When and why to attach tools from this category. */
  description: string;
}

export const TOOL_CATEGORY_COPY: Record<
  typeof CUSTOM_TOOLS_TAB | DefaultToolCategory,
  ToolCategoryCopy
> = {
  custom: {
    title: "Your tools",
    description:
      "Custom tools you have built for your organization. Attach the ones whose parameters and behavior fit this agent's job — the model will see each tool's name and description when deciding what to call. Create or edit tools from the Tools page if you do not see what you need.",
  },
  Events: {
    description:
      "Emit structured events from conversations — useful for webhooks, CRM updates, or handoff flows when the model decides something important happened. Attach pass_event when you want the agent to signal milestones (for example, a lead qualified or a booking confirmed) without encoding integration logic in the system prompt.",
  },
  Utility: {
    description:
      "General helpers for grounding and reasoning. get_time gives the model an accurate clock, optionally in a specific timezone, for scheduling and time-aware answers. think provides a scratch-pad step for longer reasoning chains before the agent replies or calls other tools.",
  },
  Agents: {
    title: "Delegate to other agents",
    description:
      "Let this agent hand work to other agents in your organization and carry on while they work. create_context starts a fresh conversation with another agent (by agent id) and returns its context_id; send_context_message drops a message into that conversation and runs it. With await_response set, the other agent's reply comes back later as a send_context_message_response tool result and this agent picks up where it left off — so it can delegate several tasks in parallel, keep talking to the user, and report back when answers land. Chats built with @ajentify/chat show the sub-agent's progress inline. Tell the agent in its prompt which agent ids it may delegate to and when to wait for a reply.",
  },
  "Agent Management": {
    title: "Agent Management",
    description:
      "Let the agent inspect, create, edit and delete the agents of its organization — including itself: system prompt (via edits), model, tools, MCP connections, schedules and phone numbers. Powerful: an agent with these tools can change or delete other agents.",
  },
  Communication: {
    title: "Communication",
    description:
      "Reach people outside the chat — email from the agent's own address. send_ajentify_email sends a markdown-authored message from agent@ajentify.com with the agent's name as the sender, and can include reply links that post a message straight back into this conversation when clicked.",
  },
  Memory: {
    description:
      "Read and write JSON documents that persist across turns in a conversation — a structured notepad for user profiles, task lists, or session state. Open or create a document with open_memory_window, inspect its shape with view_memory_shape, then use read_memory, append_memory, write_memory, and delete_memory to work with fields. Best for agents that need durable state beyond a single message.",
  },
  Filesystem: {
    description:
      "Navigate and edit filesystem memories — trees of folders (each with a description) and text files that persist across conversations and are shared by every agent in your organization. The agent starts at the filesystem's root path (/<filesystem_id>, given in the system prompt), calls list_folder to see names and descriptions, open_file to read only what it needs, and search_filesystem as a fallback. Write tools (create_folder, edit_folder_description, create_file, edit_file, append_file, move_path, delete_path) let it keep the memory current. The easiest way to attach one is the Filesystems section of the agent builder, which adds these tools and the standard prompt snippet together.",
  },
  "Web Search": {
    description:
      "Search the public web and read page content. Use web_search when the agent needs current information or sources outside its training data; follow up with view_url to fetch and summarize a specific link from the results. Pair with Utility tools when answers should be time-stamped or timezone-aware.",
  },
  "Data Window": {
    description:
      "Open large reference datasets you have uploaded as Data Windows — the agent gets a scoped view without stuffing everything into the prompt. Attach open_data_window when this agent should query or summarize one of your organization's data windows during the conversation.",
  },
  Gmail: {
    description:
      "Search, read, draft, send, label and archive mail in a connected Gmail account. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do, so attach only the ones this agent needs.",
  },
  "Google Calendar": {
    description:
      "List calendars and create, read, update or delete events — for agents that check availability or book meetings; pair with get_time so the agent knows what \"now\" means. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do.",
  },
  "Google Sheets": {
    description:
      "Read and update spreadsheets in a connected Google account — look up rows, append records, keep a tracker current. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do.",
  },
  "Google Docs": {
    description:
      "Read and write documents in a connected Google account — pull a doc into the conversation, or draft and edit one. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do.",
  },
  "Google Drive": {
    description:
      "Search, read and organise files in a connected Google Drive. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do.",
  },
  Outlook: {
    description:
      "Microsoft 365 mail — the Outlook counterpart to Gmail: list, read, draft, reply, send and move messages between folders. Connect the account under Integrations (/app/integrations) and put its integration id in the agent's prompt. The integration's read / write access limits what these tools can do.",
  },
  "Google Maps": {
    description:
      "Search places, fetch place details, and compute routes. Use for location-aware agents — travel planning, store finders, or directions. The model passes natural-language queries; results come back as structured place and route data.",
  },
  "Web Chat": {
    description:
      "Let the agent see, act on, and move around whatever app the user is in when your agent is embedded via @ajentify/chat. These are client-side tools — they run inside the host application rather than on our servers. get_page_data returns the current page's JSON snapshot plus the list of actions it exposes; do_page_action invokes one of those actions with arguments; navigate sends the user to a different in-app route (the host app routes it via the AjentifyProvider's clientSideTools handler). Attach them together when you want the agent to inspect screens, pick items, fill forms, move between pages, or trigger UI flows on behalf of the user. They are no-ops unless the host app has mounted the matching useGetPageData / useDoPageAction hooks (and a navigate handler in clientSideTools), so they're safe to leave on for agents that may or may not be used inside a chat-component-enabled app.",
  },
};
