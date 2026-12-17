import type { HistoryContext } from "@ajentify/chat";

export interface ApiUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  organizations: ApiOrganizationRef[];
}

export interface ApiOrganizationRef {
  id: string;
  name: string;
}

export interface AuthResponse {
  access_token: string;
  user: ApiUser;
}

export interface SuccessResponse {
  success: boolean;
}

/**
 * Read-only billing block serialized under `billing` on GET /organization.
 * Mirrors the backend `billing.public_view()` allow-list (contract doc 14
 * §2.2) field-for-field, including nullability. The frontend never writes
 * these directly — only via the dedicated endpoints in `lib/api/billing.ts`.
 *
 * Balance is never stored: `balance = total_transactions − total_usage`
 * (both already in USD dollars). Secret/internal fields (allow_negative, org
 * suspended, all stripe_* ids, allowance.cycle_invoice_id, and the auto_topup
 * guard internals) are intentionally NOT serialized to the frontend.
 */
export interface ApiBilling {
  total_usage: number;
  total_transactions: number;
  usage_last_calculated_at: number;
  subscription_status:
    | "none"
    | "active"
    | "past_due"
    | "incomplete"
    | "canceled";
  subscription_rate: number | null;
  subscription_interval: string;
  subscription_cancel_at: number | null; // unix secs when a cancel-at-period-end is pending; else null
  allowance?: {
    per_cycle_amount: number;
    granted_this_cycle: number;
    usage_at_grant: number;
    cycle_start: number | null;
    cycle_end: number | null;
  } | null;
  auto_topup?: {
    enabled: boolean;
    threshold: number | null;
    amount: number | null;
    suspended: boolean;
    last_error: string | null;
  } | null;
}

/**
 * A single public ledger row from GET /organization/{org_id}/transactions
 * (contract doc 14 §3.5). `metadata` is never returned to this surface.
 */
export interface ApiTransaction {
  transaction_id: string;
  type: string; // one of the doc 14 §3.4 enum
  amount: number; // signed USD dollars
  currency: string; // "USD"
  description?: string | null;
  created_at: number; // unix seconds
}

export interface ApiOrganization {
  org_id: string;
  name: string;
  users: string[];
  webhook_url?: string | null;
  webhook_signing_api_key_id?: string | null;
  created_at: number;
  updated_at: number;
  billing?: ApiBilling | null; // null only for un-backfilled legacy orgs
}

export interface ApiLLMModel {
  model: string;
  model_provider: string;
  // text (base) rate fields — the canonical 4 buckets (USD / 1M tokens)
  input_token_cost: number;
  cache_hit_token_cost?: number | null;
  cache_write_token_cost?: number | null;
  output_token_cost: number;
  // audio-modality rate fields (realtime only)
  audio_input_token_cost?: number | null;
  audio_cache_hit_token_cost?: number | null;
  audio_cache_write_token_cost?: number | null;
  audio_output_token_cost?: number | null;
  context_window_size: number;
  order?: number | null;
  use_responses_api?: boolean;
  /**
   * A voice model (OpenAI Realtime API): selectable as an agent's
   * `voice_model_id`, never as its `model_id`. Read it through `isVoiceModel`
   * in `@/lib/models`.
   */
  is_realtime?: boolean;
  is_transcription?: boolean;
  /**
   * The provider has shut this model down. It is still listed so existing
   * agents and usage records resolve, but the API refuses to select it and a
   * conversation on it fails. Offer it in a selector only as the current value.
   */
  is_decommissioned?: boolean;
}

export interface ApiParameterDefinition {
  pd_id: string;
  org_id: string;
  schema: Record<string, unknown>;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateParameterDefinitionParams {
  org_id?: string;
  schema: Record<string, unknown>;
}

export interface UpdateParameterDefinitionParams {
  schema: Record<string, unknown>;
}

export interface ApiTool {
  tool_id: string;
  org_id: string;
  name: string;
  description?: string | null;
  pd_id?: string | null;
  code?: string | null;
  pass_context: boolean;
  is_async: boolean;
  is_client_side_tool: boolean;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateToolParams {
  org_id?: string;
  name: string;
  description: string;
  pd_id?: string | null;
  code?: string | null;
  pass_context?: boolean;
  is_async?: boolean;
  is_client_side_tool?: boolean;
}

export type UpdateToolParams = Partial<Omit<CreateToolParams, "org_id">>;

export interface ApiAgent {
  agent_id: string;
  agent_name: string;
  agent_description: string;
  prompt: string;
  org_id: string;
  is_public: boolean;
  agent_speaks_first?: boolean;
  tools?: string[];
  mcp_connections?: string[];
  uses_prompt_args?: boolean;
  prompt_arg_names?: string[];
  voice_id?: string | null;
  realtime_voice?: string | null;
  initialize_tool_id?: string | null;
  /** The messaging (text) model. Empty means the platform default text model. */
  model_id?: string | null;
  /**
   * The model voice calls run on (a models row with `is_realtime`). Empty
   * means the platform default voice model. An agent saved before this field
   * existed may still have its voice row in `model_id`: read both through
   * `resolveAgentModels` in `@/lib/models`.
   */
  voice_model_id?: string | null;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateAgentParams {
  agent_name: string;
  agent_description: string;
  prompt: string;
  org_id?: string;
  is_public: boolean;
  agent_speaks_first?: boolean;
  tools?: string[];
  mcp_connections?: string[];
  uses_prompt_args?: boolean;
  prompt_arg_names?: string[];
  voice_id?: string | null;
  realtime_voice?: string | null;
  initialize_tool_id?: string | null;
  /** The messaging (text) model; the API refuses a voice model here. */
  model_id?: string | null;
  /** The voice model; null (on update) goes back to the platform default. */
  voice_model_id?: string | null;
}

export type UpdateAgentParams = Partial<Omit<CreateAgentParams, "org_id">>;

/** An agent that a deleted tool / MCP connection was removed from. */
export interface DetachedAgent {
  agent_id: string;
  agent_name: string;
}

/**
 * Body of `DELETE /tool/{tool_id}` and `DELETE /mcp-connection/{id}`: the API
 * removes the resource from every agent that used it and names those agents.
 * `detached_agents` is absent on an API that predates that behaviour.
 */
export interface DeleteWithDetachResponse {
  success: boolean;
  detached_agents?: DetachedAgent[];
}

/**
 * Built-in tool shipped by the platform. Distinct from `ApiTool`: default
 * tools have no `org_id`, no ParameterDefinition (their JSON schema is
 * inlined as `parameters`), and carry a `category` used to group them in
 * the agent designer.
 */
export interface ApiDefaultTool {
  tool_id: string;
  name: string;
  description?: string | null;
  parameters: Record<string, unknown>;
  pass_context?: boolean;
  is_async?: boolean;
  is_client_side_tool?: boolean;
  category: string;
}

export interface GetDefaultToolsResponse {
  tools: ApiDefaultTool[];
}

export interface GetAgentsResponse {
  agents: ApiAgent[];
}
export interface GetToolsResponse {
  tools: ApiTool[];
}
export interface GetParameterDefinitionsResponse {
  parameter_definitions: ApiParameterDefinition[];
}
/** The models the platform uses for an agent that names none. */
export interface ApiModelDefaults {
  /** Default messaging (text) model. */
  model_id: string;
  /** Default voice model. */
  voice_model_id: string;
}

export interface GetModelsResponse {
  models: ApiLLMModel[];
  /** Absent on an API that predates `voice_model_id`. */
  defaults?: ApiModelDefaults | null;
}

/**
 * Org-token metadata as returned by GET /api-keys. The raw JWT is never
 * exposed in the list view — only a hint built from its last 8 chars.
 */
export interface ApiAPIKeySummary {
  api_key_id: string;
  org_id: string;
  token_hint: string;
  valid: boolean;
  created_at: number;
}

/** Full APIKey, returned only when a new key is generated. */
export interface ApiAPIKey {
  api_key_id: string;
  org_id: string;
  token: string;
  valid: boolean;
  type: "org" | "client";
  user_id: string;
  client_id?: string | null;
  created_at: number;
  updated_at: number;
  expires_at?: number | null;
}

export interface GetAPIKeysResponse {
  api_keys: ApiAPIKeySummary[];
}

export interface ApiDataWindow {
  data_window_id: string;
  org_id: string;
  name?: string | null;
  description?: string | null;
  data: string;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateDataWindowParams {
  org_id?: string;
  name?: string | null;
  description?: string | null;
  data: string;
}

export interface UpdateDataWindowParams {
  name?: string | null;
  description?: string | null;
  data?: string | null;
}

export interface GetDataWindowsResponse {
  data_windows: ApiDataWindow[];
}

export type IntegrationAccess = "read" | "write";

export type IntegrationStatus = "active" | "needs_reauth";

/**
 * The public view of an integration. Tokens and provider config never leave
 * the API, so there is nothing secret in this shape.
 */
export interface ApiIntegration {
  integration_id: string;
  org_id: string;
  /** Integration type key, e.g. "gmail" (see `GET /integration-types`). */
  type: string;
  provider: string | null;
  /** Email of the connected account. */
  account: string | null;
  /** Provider scopes actually granted. */
  granted_scopes: string[];
  /** What the granted scopes allow, derived by the API. */
  access: IntegrationAccess[];
  status: IntegrationStatus;
  created_at: number;
  updated_at: number;
}

export interface ApiIntegrationType {
  type: string;
  provider: string;
  label: string;
  /** Ajentify resource the type maps to, e.g. "calendar". */
  resource: string;
  access_options: IntegrationAccess[];
}

export interface GetIntegrationTypesResponse {
  types: ApiIntegrationType[];
}

export interface IntegrationAuthUrlParams {
  type: string;
  access: IntegrationAccess[];
  org_id?: string;
}

export interface IntegrationAuthUrlResponse {
  auth_url: string;
}

export interface IntegrationAuthCodeParams {
  code: string;
  /** Opaque, signed by the API. Passed back untouched. */
  state: string;
}

export interface GetIntegrationsResponse {
  integrations: ApiIntegration[];
}

// --- MCP Connections ---------------------------------------------------------

export interface McpToolDef {
  name: string;
  description?: string | null;
  input_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown> | null;
}

export interface ApiMcpConnection {
  mcp_connection_id: string;
  org_id: string;
  name: string;
  mcp_url: string;
  requires_auth: boolean;
  access_token?: string | null;
  refresh_token?: string | null;
  token_endpoint?: string | null;
  client_id?: string | null;
  issuer?: string | null;
  selected_tools: McpToolDef[];
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateMcpConnectionParams {
  name: string;
  mcp_url: string;
  requires_auth?: boolean;
  access_token?: string | null;
  refresh_token?: string | null;
  token_endpoint?: string | null;
  client_id?: string | null;
  issuer?: string | null;
  selected_tools?: McpToolDef[];
  org_id?: string;
}

export type UpdateMcpConnectionParams = Partial<Omit<CreateMcpConnectionParams, "org_id">>;

export interface GetMcpConnectionsResponse {
  mcp_connections: ApiMcpConnection[];
}

// --- Agent schedules ---------------------------------------------------------

export type ScheduleRunStatus = "ok" | "error";

export interface ApiSchedule {
  schedule_id: string;
  org_id: string;
  agent_id: string;
  /** Optional legacy label; the UI titles rows by their expression instead. */
  name: string | null;
  /**
   * EventBridge Scheduler syntax verbatim: `rate(2 hours)` |
   * `cron(0 9 ? * MON-FRI *)` | `at(2026-11-05T09:00:00)`.
   */
  schedule_expression: string;
  /** IANA zone, e.g. "Australia/Melbourne". */
  timezone: string;
  enabled: boolean;
  prompt_args: Record<string, string> | null;
  /** Optional kick-off human message sent before the agent is invoked. */
  message: string | null;
  created_by: string;
  client_id: string;
  created_at: number;
  updated_at: number;
  run_count: number;
  last_run_at: number | null;
  last_context_id: string | null;
  last_status: ScheduleRunStatus | null;
  last_error: string | null;
}

export interface CreateScheduleParams {
  agent_id: string;
  name?: string | null;
  schedule_expression: string;
  timezone?: string;
  enabled?: boolean;
  prompt_args?: Record<string, string> | null;
  message?: string | null;
}

export type UpdateScheduleParams = Partial<Omit<CreateScheduleParams, "agent_id">>;

export interface GetSchedulesResponse {
  schedules: ApiSchedule[];
}

/** `job.result` of the always-async `POST /schedule/{id}/run` job. */
export interface RunScheduleResult {
  schedule: ApiSchedule;
  context_id: string;
}

// --- Telephony (phone numbers) -----------------------------------------------

export type PhoneNumberProvider = "twilio";
/** `ajentify` = number lives in Ajentify's Twilio account; `byo` = the
 *  customer's own Twilio number pointed at our voice webhook. */
export type PhoneNumberOwnership = "ajentify" | "byo";

export interface ApiPhoneNumber {
  phone_number_id: string;
  org_id: string;
  /** E.164, e.g. "+61400000000". */
  phone_number: string;
  provider: PhoneNumberProvider;
  ownership: PhoneNumberOwnership;
  /** The agent that answers calls to this number; null = unattached. */
  agent_id: string | null;
  friendly_name: string | null;
  twilio_account_sid: string | null;
  twilio_phone_number_sid: string | null;
  /** The auth token itself is never returned; only whether one is stored. */
  has_twilio_auth_token: boolean;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface CreatePhoneNumberParams {
  org_id?: string;
  phone_number: string;
  /** Required: Ajentify verifies Twilio's X-Twilio-Signature with it. */
  twilio_auth_token: string;
  /** Optional `AC…` sid; when set only calls from that account are accepted. */
  twilio_account_sid?: string | null;
  agent_id?: string | null;
  friendly_name?: string | null;
}

/**
 * `agent_id: null` detaches; `twilio_account_sid: null` clears the account
 * restriction. `twilio_auth_token` is replace-only — a BYO row must always
 * keep a token, so omit it to keep the current one.
 */
export interface UpdatePhoneNumberParams {
  agent_id?: string | null;
  friendly_name?: string | null;
  twilio_auth_token?: string;
  twilio_account_sid?: string | null;
}

export interface GetPhoneNumbersResponse {
  phone_numbers: ApiPhoneNumber[];
}

// Endpoint 1 (auth resolution) input.
export interface DiscoverMcpParams {
  mcp_url: string;
}

// Endpoint 1 (auth resolution): whether the server needs OAuth and, if so, its
// authorize/token endpoints plus a ready-to-use client_id (resolved + cached
// server-side: static creds / CIMD / DCR).
export interface DiscoverMcpResponse {
  requires_auth: boolean;
  authorization_endpoint?: string | null;
  token_endpoint?: string | null;
  client_id?: string | null;
  authorization_params?: Record<string, string> | null;
  scope?: string | null;
  resource?: string | null;
  issuer?: string | null;
}

// Endpoint 2 (tools): relay tools/list. Pass an mcp_connection_id for an
// existing connection to enable server-side token refresh on a 401.
export interface ListMcpToolsParams {
  mcp_url?: string;
  access_token?: string | null;
  mcp_connection_id?: string | null;
}

export interface ListMcpToolsResponse {
  tools: McpToolDef[];
  needs_reauth: boolean;
}

// Server-side proxy: OAuth token exchange (authorization_code / refresh_token).
export interface McpTokenParams {
  token_endpoint: string;
  grant_type: "authorization_code" | "refresh_token";
  client_id: string;
  issuer?: string | null;
  code?: string;
  code_verifier?: string;
  redirect_uri?: string;
  refresh_token?: string;
  resource?: string;
}

export interface McpTokenResponse {
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string | null;
  expires_in?: number | null;
  scope?: string | null;
}

export interface ApiJSONDocument {
  document_id: string;
  name: string;
  data: Record<string, unknown>;
  org_id: string;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
  is_public: boolean;
}

export interface CreateJSONDocumentParams {
  name: string;
  data: Record<string, unknown>;
  org_id?: string;
  is_public?: boolean;
}

export interface UpdateJSONDocumentParams {
  name?: string;
  data?: Record<string, unknown>;
  is_public?: boolean;
  stage_id?: string | null;
  logical_name?: string | null;
}

export interface GetJSONDocumentsResponse {
  json_documents: ApiJSONDocument[];
}

/* -------------------------------------------------------------------------- */
/* Filesystem memory                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A filesystem memory: a tree of folders (with descriptions) and UTF-8 text
 * files an agent navigates with the `Filesystem` tool category. REST paths
 * are *internal* (`/projects/notes.md`, root `/`); the path an agent uses is
 * `/<filesystem_id>` + internal path (see `lib/filesystems/paths.ts`).
 */
export interface ApiFilesystem {
  filesystem_id: string;
  org_id: string;
  name: string;
  /** Doubles as the root folder's description. */
  description: string;
  created_at: number;
  updated_at: number;
}

export interface CreateFilesystemParams {
  org_id?: string;
  name: string;
  description: string;
}

export interface UpdateFilesystemParams {
  name?: string;
  description?: string;
}

export interface GetFilesystemsResponse {
  filesystems: ApiFilesystem[];
}

export interface DeleteCounts {
  folders: number;
  files: number;
}

export interface DeleteFilesystemResponse {
  filesystem_id: string;
  deleted: DeleteCounts;
}

export type FilesystemNodeType = "folder" | "file";

/** One row of `GET /filesystem/{id}/tree` — flat, sorted by path, no content. */
export interface ApiFilesystemTreeNode {
  path: string;
  type: FilesystemNodeType;
  name: string;
  parent_path: string;
  description?: string | null;
  size_bytes: number;
  updated_at: number;
}

export interface GetFilesystemTreeResponse {
  filesystem_id: string;
  name: string;
  description: string;
  nodes: ApiFilesystemTreeNode[];
}

export interface ApiFilesystemFileNode {
  type: "file";
  path: string;
  name: string;
  parent_path: string;
  content: string;
  size_bytes: number;
  created_at: number;
  updated_at: number;
}

export interface ApiFilesystemFolderChild {
  name: string;
  path: string;
  type: FilesystemNodeType;
  description?: string | null;
  size_bytes?: number;
}

export interface ApiFilesystemFolderNode {
  type: "folder";
  path: string;
  name: string;
  parent_path: string;
  description: string;
  children: ApiFilesystemFolderChild[];
}

export type ApiFilesystemNode = ApiFilesystemFileNode | ApiFilesystemFolderNode;

/** Folder node as returned by the folder mutators (no children listing). */
export interface ApiFilesystemFolderResult {
  type: "folder";
  path: string;
  name: string;
  parent_path: string;
  description: string;
  created_at?: number;
  updated_at?: number;
}

/** File node as returned by the file mutators (no content). */
export interface ApiFilesystemFileResult {
  type: "file";
  path: string;
  name: string;
  parent_path: string;
  size_bytes: number;
  created_at?: number;
  updated_at: number;
}

export interface CreateFolderParams {
  path: string;
  description: string;
  create_parents?: boolean;
}

export interface UpdateFolderParams {
  path: string;
  description: string;
}

export interface CreateFileParams {
  path: string;
  content: string;
  create_parents?: boolean;
}

export interface UpdateFileParams {
  path: string;
  content: string;
  /** Optimistic lock — the API answers 409 `conflict` if the file changed since. */
  expected_updated_at?: number;
}

export interface MovePathParams {
  source_path: string;
  destination_path: string;
  create_parents?: boolean;
}

export interface MovePathResponse {
  source_path: string;
  destination_path: string;
  type: FilesystemNodeType;
}

export interface DeleteNodeResponse {
  path: string;
  type: FilesystemNodeType;
  deleted: DeleteCounts;
}

export type FilesystemSearchScope = "names" | "contents" | "both";

export interface FilesystemSearchMatch {
  path: string;
  type: FilesystemNodeType;
  matched_on: string;
  snippet?: string | null;
}

export interface FilesystemSearchResponse {
  query: string;
  path: string;
  matches: FilesystemSearchMatch[];
  truncated: boolean;
}

export interface ApiStage {
  stage_id: string;
  org_id: string;
  name: string;
  description?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateStageParams {
  org_id?: string;
  name: string;
  description?: string | null;
}

export interface UpdateStageParams {
  name?: string;
  description?: string | null;
}

export interface GetStagesResponse {
  stages: ApiStage[];
}

export type DeleteStageMode = "detach" | "destroy";

// --- Manifest / Deploy types ------------------------------------------------

export interface ManifestTool {
  name: string;
  description?: string | null;
  input_schema?: Record<string, unknown> | null;
  code?: string | null;
  pass_context?: boolean;
  is_async?: boolean;
  is_client_side_tool?: boolean;
}

export interface ManifestSRE {
  name: string;
  description?: string | null;
  output_schema: Record<string, unknown>;
  is_public?: boolean;
  prompt_template: string;
  variable_names?: string[] | null;
  model_id?: string | null;
}

export interface ManifestAgent {
  name: string;
  description: string;
  prompt: string;
  is_public?: boolean;
  agent_speaks_first?: boolean;
  tools?: string[];
  uses_prompt_args?: boolean;
  prompt_arg_names?: string[];
  voice_id?: string | null;
  realtime_voice?: string | null;
  initialize_tool_id?: string | null;
  model_id?: string | null;
  voice_model_id?: string | null;
}

export interface Manifest {
  $schema?: string;
  tools?: Record<string, ManifestTool>;
  sres?: Record<string, ManifestSRE>;
  agents?: Record<string, ManifestAgent>;
}

export interface DeployRequest {
  stage: string;
  org_id?: string;
  manifest: Manifest;
}

export interface ResourceOp {
  kind: "parameter_definition" | "tool" | "sre" | "agent";
  op: "create" | "update" | "delete" | "noop";
  logical_name: string;
  resource_id: string | null;
  diff_summary: string | null;
}

export interface DeployResponse {
  stage_id: string;
  stage_name: string;
  stage_created: boolean;
  summary: { create: number; update: number; delete: number; noop: number };
  operations: ResourceOp[];
}

export interface ApiStructuredResponseEndpoint {
  sre_id: string;
  org_id: string;
  name: string;
  description?: string | null;
  pd_id: string;
  is_public: boolean;
  prompt_template?: string | null;
  variable_names?: string[] | null;
  model_id?: string | null;
  stage_id?: string | null;
  logical_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CreateSREParams {
  org_id?: string;
  name: string;
  description?: string | null;
  pd_id: string;
  is_public?: boolean;
  prompt_template: string;
  variable_names?: string[] | null;
  model_id?: string | null;
}

export interface UpdateSREParams {
  name?: string;
  description?: string | null;
  pd_id?: string;
  is_public?: boolean;
  prompt_template?: string;
  variable_names?: string[] | null;
  model_id?: string | null;
  stage_id?: string | null;
  logical_name?: string | null;
}

export interface GetSREsResponse {
  sres: ApiStructuredResponseEndpoint[];
}

/**
 * A single day's usage. Costs are NUMERIC (USD); per-bucket token counts and
 * per-bucket costs feed the stacked daily bar chart. Bucket order is always
 * input / cache_hit / cache_write / output.
 */
export interface DailyUsage {
  date: string;
  // token buckets
  input_tokens: number;
  cache_hit_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  // cost buckets (USD)
  input_cost: number;
  cache_hit_cost: number;
  cache_write_cost: number;
  output_cost: number;
  total_cost: number;
}

/**
 * Usage for a single (model, modality) pair. A realtime model yields separate
 * `text` and `audio` rows; the transcription model is its own `transcription`
 * row. Costs are NUMERIC (USD).
 */
export interface ModelUsage {
  model: string;
  modality: string;
  // token buckets
  input_tokens: number;
  cache_hit_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  // cost buckets (USD)
  input_cost: number;
  cache_hit_cost: number;
  cache_write_cost: number;
  output_cost: number;
  cost: number;
}

export interface UsageResponse {
  daily_usage: DailyUsage[];
  total_cost: number;
  model_costs: ModelUsage[];
}

/* -------------------------------------------------------------------------- */
/* Contexts (read-only inspector)                                             */
/* -------------------------------------------------------------------------- */

/**
 * A single conversation message on a context. The GET /context/{id} endpoint
 * returns a discriminated union: plain messages carry `sender`/`message`,
 * while tool activity (only present when `with_tool_calls=true`) arrives as
 * `tool_call` / `tool_response` entries.
 */
export type ApiContextMessage =
  | { sender: "ai" | "human" | "system"; message: string }
  | {
      type: "tool_call";
      tool_call_id: string;
      tool_name: string;
      tool_input?: Record<string, unknown> | null;
    }
  | {
      type: "tool_response";
      tool_call_id: string;
      tool_output: string;
    };

export type ContextOwnerKind = "api_key" | "public" | "user";

/** Full context as returned by GET /context/{context_id}. */
export interface ApiContext {
  context_id: string;
  agent_id: string;
  org_id?: string | null;
  user_id: string;
  client_id?: string | null;
  /**
   * Short title and summary of the conversation, written by the API. Null or
   * absent on older conversations, and on a new one until its first exchange.
   */
  title?: string | null;
  summary?: string | null;
  messages: ApiContextMessage[];
  /** Snapshot of the agent's resolved system prompt at context-creation time. */
  system_prompt?: string | null;
  user_defined?: Record<string, unknown> | null;
  model_id?: string | null;
  /** How full the model's context window is after the last model call, 0–100. */
  context_percentage?: number | null;
  /**
   * Cumulative cost in USD of every LLM call made for this context, including
   * the sub-agent contexts it spawned. Null when nothing has been recorded
   * (no model call since cost tracking shipped).
   */
  total_cost?: number | null;
  created_at: number;
  updated_at: number;
  expires_at?: number | null;
}

/** Row shape returned by the paginated GET /org-contexts list endpoint. */
export interface ApiOrgContextSummary {
  context_id: string;
  agent_id: string;
  org_id: string;
  user_id: string;
  client_id?: string | null;
  owner_kind: ContextOwnerKind;
  /**
   * Short title of the conversation, written by the API. Null or absent on
   * older conversations, and on a new one until its first exchange.
   */
  title?: string | null;
  last_message_preview?: string | null;
  /**
   * Cumulative cost in USD of every LLM call made for this context, including
   * the sub-agent contexts it spawned. Null when nothing has been recorded
   * (no model call since cost tracking shipped).
   */
  total_cost?: number | null;
  created_at: number;
  updated_at: number;
  expires_at?: number | null;
}

/**
 * Row of GET /context-history. `HistoryContext` in `@ajentify/chat` 0.11 does
 * not declare `title` / `summary`; the SDK hands the rows it is given back
 * unchanged, so they are on the rows `useContextHistory()` returns whenever
 * the API sent them. Null or absent on older conversations, and on a new one
 * until its first exchange.
 */
export type ApiHistoryContext = HistoryContext & {
  title?: string | null;
  summary?: string | null;
};

export interface GetOrgContextsResponse {
  contexts: ApiOrgContextSummary[];
  next_cursor?: string | null;
}

// ---------------------------------------------------------------------------
// Jobs (GET /job/{job_id}; 202 bodies from async routes)
// Mirrors `ajentify-api` `Models/Job.py::public_dict` — everything on the row
// except `callback_token` and `principal`.
// ---------------------------------------------------------------------------

export type JobStatus = "queued" | "in_progress" | "completed" | "error";

export type DeletionPhase =
  | "cancel_subscription"
  | "delete_resources"
  | "delete_org"
  | "leave_orgs"
  | "delete_user"
  | "done";

export type DeletionResourceStatus = "pending" | "in_progress" | "done";

export interface DeletionResourceProgress {
  deleted: number;
  /** null while the backend hasn't counted the resource type yet. */
  total: number | null;
  status: DeletionResourceStatus;
}

export type DeletionOrgAction = "leave" | "delete";
export type DeletionOrgStatus = "pending" | "in_progress" | "done" | "error";

export interface DeletionOrgProgress {
  org_id: string;
  name: string;
  action: DeletionOrgAction;
  status: DeletionOrgStatus;
}

/**
 * `job.data.progress` for DELETE /organization/{org_id} and DELETE /user.
 * `resources` keys are resource-type names (agents, tools, …); render whatever
 * arrives — the set may grow without a frontend change.
 */
export interface DeletionProgress {
  kind: "organization" | "user";
  phase: DeletionPhase;
  org_id?: string;
  orgs?: DeletionOrgProgress[];
  resources: Record<string, DeletionResourceProgress>;
}

export interface ApiJobError {
  status_code: number;
  message: string;
  code?: string;
}

export interface ApiJobData {
  progress?: DeletionProgress;
  cursor?: unknown;
  chain_seq?: number;
  heartbeat_at?: number;
  logs?: unknown[];
  results?: unknown;
  [key: string]: unknown;
}

export interface ApiJob {
  job_id: string;
  owner_id: string;
  status: JobStatus;
  message?: string | null;
  data: ApiJobData;
  result?: unknown;
  error?: ApiJobError | null;
  route?: string | null;
  method?: string | null;
  request_id?: string | null;
  callback_url?: string | null;
  created_at: number;
  updated_at: number;
  started_at?: number | null;
  finished_at?: number | null;
  expires_at?: number | null;
}

/** 202 body: the job row plus `request_id` and (authenticated callers) `poll_url`. */
export interface ApiJobAccepted extends ApiJob {
  request_id: string;
  poll_url?: string;
}

/** 202 body of DELETE /user — also lists what happens to each org. */
export interface ApiUserDeletionAccepted extends ApiJobAccepted {
  orgs: Array<{ org_id: string; name: string; action: DeletionOrgAction }>;
}

// ---------------------------------------------------------------------------
// Organization members & invites (docs/api/organization-members.md)
// ---------------------------------------------------------------------------

export interface ApiOrgMember {
  user_id: string;
  email: string;
  first_name: string;
  last_name: string;
}

export interface GetOrgMembersResponse {
  members: ApiOrgMember[];
}

export interface ApiInvite {
  /** `"<org_id>#<email>"` — must be percent-encoded in URLs. */
  invite_id: string;
  org_id: string;
  email: string;
  invited_by_user_id: string;
  org_name: string;
  created_at: number;
  expires_at: number;
}

export interface GetOrgInvitesResponse {
  invites: ApiInvite[];
}

export type InviteMemberResponse =
  | { status: "added"; member: ApiOrgMember }
  | { status: "invited"; invite: ApiInvite };
