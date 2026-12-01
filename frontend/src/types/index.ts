export interface InterfaceTraffic {
  name: string;
  rx_bytes: number;
  tx_bytes: number;
  rx_speed: number;
  tx_speed: number;
  total_rx: number;
  total_tx: number;
}

export interface TrafficSummary {
  total_rx_speed: number;
  total_tx_speed: number;
  total_rx_bytes: number;
  total_tx_bytes: number;
  interfaces: InterfaceTraffic[];
  timestamp: number;
}

export interface SocketEntry {
  protocol: string;
  local_ip: string;
  local_port: number;
  remote_ip: string | null;
  remote_port: number | null;
  state: string;
  pid: number | null;
  process_name: string | null;
  app_name?: string | null;
  exe_path?: string | null;
  category?: string | null;
}

export interface SocketsPayload {
  listening_ports: SocketEntry[];
  active_connections: SocketEntry[];
  timestamp: number;
}

export interface LatencyTarget {
  name: string;
  host: string;
  port: number;
  latency_ms: number | null;
  is_alive: boolean;
  last_checked: number;
}

export interface CapturedPacket {
  id: number;
  timestamp: number;
  protocol: string;
  src_ip: string;
  src_port: number | null;
  dst_ip: string;
  dst_port: number | null;
  length: number;
  info: string;
}

export interface SystemStats {
  cpu_usage: number;
  memory_used: number;
  memory_total: number;
  memory_percent: number;
  uptime_secs: number;
  os_name: string;
  host_name: string;
  sniffer_active: boolean;
  sniffer_device: string | null;
  sniffer_error: string | null;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpu_usage: number;
  memory_bytes: number;
  memory_percent: number;
  disk_read_bytes: number;
  disk_written_bytes: number;
  status: string;
}

export interface DiskInfo {
  name: string;
  mount_point: string;
  total_bytes: number;
  available_bytes: number;
  used_bytes: number;
  used_percent: number;
  file_system: string;
  is_removable: boolean;
}

export interface BatteryInfo {
  percentage: number;
  is_charging: boolean;
  state: string;
  time_remaining: string | null;
}

export interface DevToolInfo {
  name: string;
  category: string;
  version: string | null;
  path: string | null;
  is_installed: boolean;
}

export interface CleanerItem {
  id: string;
  name: string;
  category: string;
  path: string | null;
  size_bytes: number;
  size_human: string;
  is_cleanable: boolean;
}

export interface GitProjectInfo {
  name: string;
  path: string;
  branch: string;
  is_dirty: boolean;
  uncommitted_count: number;
  status_error?: string | null;
  ahead: number;
  behind: number;
  last_commit_msg: string;
  last_commit_author: string;
  last_commit_time: string;
}

export interface GitIdentityInfo {
  user_name: string | null;
  user_email: string | null;
  signing_key: string | null;
  editor: string | null;
  default_branch: string | null;
  credential_helper: string | null;
  config_path: string;
}

export interface GitHubAccountInfo {
  username: string | null;
  host: string;
  git_protocol: string;
  is_authenticated: boolean;
  status_text: string;
  /** Machine-readable auth state used for localization; additive for API compatibility. */
  status_code?: string;
}

export interface GitAccountSummary {
  git: GitIdentityInfo;
  github: GitHubAccountInfo | null;
}

export interface AppVersionInfo {
  name: string;
  bundle_id: string | null;
  category: string;
  version: string | null;
  is_installed: boolean;
  path: string;
  icon_type: string;
}

export interface MachineHardwareInfo {
  model_name: string;
  chip_name: string;
  cpu_cores: number;
  memory_total_human: string;
  memory_total_bytes: number;
  arch: string;
  os_name: string;
  os_version: string;
  build_version: string;
  kernel_version: string;
  default_shell: string;
  sip_status: string;
  host_name: string;
  current_user: string;
}

export interface MachineInfoSummary {
  hardware: MachineHardwareInfo;
  core_apps: AppVersionInfo[];
}

export interface HostEntry {
  ip: string;
  domain: string;
  is_enabled: boolean;
  line_number: number;
}

export interface SpeedTestResult {
  download_mbps: number;
  duration_secs: number;
  bytes_downloaded: number;
  server: string;
}

export interface PingResponse {
  host: string;
  is_alive: boolean;
  avg_latency_ms: number | null;
  min_latency_ms: number | null;
  max_latency_ms: number | null;
  packets_sent: number;
  packets_received: number;
  raw_output: string;
}

export interface OpsResponse {
  success: boolean;
  message: string;
  data?: any;
}

export interface ConfirmModalConfig {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface ObsidianNoteItem {
  rel_path: string;
  title: string;
  size_bytes: number;
  modified_timestamp: number;
  modified_human: string;
  tags: string[];
  word_count: number;
  preview_snippet: string;
}

export interface ObsidianTagItem {
  name: string;
  count: number;
}

export interface ObsidianVaultSummary {
  vault_name: string;
  vault_path: string;
  total_notes: number;
  total_words: number;
  total_attachments: number;
  total_folders: number;
  disk_size_bytes: number;
  disk_size_human: string;
  git_branch: string | null;
  git_dirty: boolean;
  git_uncommitted_count: number;
  recent_notes: ObsidianNoteItem[];
  top_tags: ObsidianTagItem[];
}

export interface ObsidianNoteDetail {
  rel_path: string;
  title: string;
  content: string;
  tags: string[];
  modified_human: string;
  word_count: number;
  size_bytes: number;
}

export interface ObsidianSearchMatch {
  rel_path: string;
  title: string;
  line_number: number;
  line_content: string;
}

export interface ObsidianSearchResponse {
  query: string;
  total_matches: number;
  matches: ObsidianSearchMatch[];
}

export interface QuickCapturePayload {
  content: string;
  target?: string;
  tag?: string;
}

export interface OpenObsidianPayload {
  file_path?: string;
  target_app?: 'obsidian' | 'finder' | 'code' | 'terminal';
}

export interface UpdateCheckResponse {
  has_update: boolean;
  current_version: string;
  latest_version: string;
  release_notes: string;
  download_url: string | null;
  asset_name: string | null;
  asset_size_bytes: number | null;
  published_at: string | null;
  error_msg: string | null;
}

export interface UpdateApplyRequest {
  download_url?: string | null;
}

export interface UpdateApplyResponse {
  success: boolean;
  message: string;
  new_version?: string | null;
}

export interface UpdateProgressResponse {
  status:
    | 'Idle'
    | 'Checking'
    | 'Downloading'
    | 'Extracting'
    | 'Replacing'
    | 'Restarting'
    | 'Failed'
    | 'Success';
  payload?: {
    percent?: number;
    downloaded_bytes?: number;
    total_bytes?: number;
    step?: string;
    countdown_sec?: number;
    error?: string;
    message?: string;
  };
}

export interface VersionBackupInfo {
  version: string;
  filename: string;
  file_path: string;
  size_bytes: number;
  created_at: string;
}

export interface UpdateRollbackResponse {
  success: boolean;
  message: string;
}

export interface SavePointSnapshot {
  commit_hash: string;
  short_hash: string;
  title: string;
  author: string;
  created_at: string;
  relative_time: string;
  is_save_point: boolean;
  is_head: boolean;
  changed_files_summary?: string | null;
}

export interface SnapshotsListResponse {
  project_name: string;
  project_path: string;
  current_branch: string;
  is_dirty: boolean;
  uncommitted_count: number;
  snapshots: SavePointSnapshot[];
}

export interface SnapshotActionResponse {
  success: boolean;
  message: string;
  snapshot?: SavePointSnapshot | null;
}

export interface WebArtifactInfo {
  port: number;
  url: string;
  title?: string | null;
  framework: string;
  status_code?: number | null;
  response_time_ms?: number | null;
  pid?: number | null;
  process_name?: string | null;
  is_healthy: boolean;
}

export interface LlmApiLatency {
  provider_id: string;
  name: string;
  endpoint: string;
  is_reachable: boolean;
  latency_ms?: number | null;
  status_code?: number | null;
  error_message?: string | null;
}

export interface OllamaModelInfo {
  name: string;
  size_bytes: number;
  vram_bytes: number;
  format: string;
  family: string;
  parameter_size: string;
  quantization_level: string;
  expires_at?: string | null;
}

export interface OllamaStatusResponse {
  is_running: boolean;
  version?: string | null;
  total_vram_used_bytes: number;
  loaded_models: OllamaModelInfo[];
  installed_models: string[];
}

export interface EnvVarEntry {
  name: string;
  value: string;
  is_secret: boolean;
  category: string;
}

export interface PathEntry {
  index: number;
  path: string;
  exists: boolean;
}

export interface DetectedApiKey {
  key: string;
  value: string;
  provider: string;
  category: string;
  source: string;
  icon: string;
}

export interface LocalAgentInfo {
  id: string;
  name: string;
  category: string;
  is_installed: boolean;
  is_running: boolean;
  version: string | null;
  path: string | null;
  app_bundle: string | null;
  icon: string;
  description: string;
  pid: number | null;
}

export interface EnvVarsPayload {
  shell: string;
  user: string;
  home: string;
  proxy_configured: boolean;
  proxy_summary?: string | null;
  path_entries: PathEntry[];
  env_vars: EnvVarEntry[];
  detected_api_keys: DetectedApiKey[];
}

export type EventKind =
  | 'service_started'
  | 'service_degraded'
  | 'action_requested'
  | 'action_confirmation_required'
  | 'action_succeeded'
  | 'action_failed';

export type EventSeverity = 'info' | 'warning' | 'error' | 'critical';
export type ActionRisk = 'safe' | 'confirmation_required' | 'administrator_required';
export type ActionParameterType = 'string' | 'integer' | 'boolean' | 'string_list';
export type ActionExecutionStatus =
  | 'pending'
  | 'indeterminate'
  | 'confirmation_required'
  | 'succeeded'
  | 'failed'
  | 'denied';
export type ActionOrigin =
  | 'api'
  | 'command_palette'
  | 'legacy_endpoint'
  | 'automation'
  | 'menu_bar'
  | 'peer';

export interface WorkstationEvent {
  event_id: string;
  device_id: string;
  event_type: EventKind;
  severity: EventSeverity;
  source: string;
  occurred_at: number;
  correlation_id: string;
  schema_version: number;
  payload: Record<string, unknown>;
}

export interface EventQuery {
  device_id?: string;
  event_type?: EventKind;
  severity?: EventSeverity;
  source?: string;
  before?: string;
  limit?: number;
}

export interface EventPage {
  items: WorkstationEvent[];
  next_cursor?: string | null;
  storage_degraded: boolean;
}

export interface ActionParameterDefinition {
  name: string;
  value_type: ActionParameterType;
  required: boolean;
  label_key: string;
}

export interface ActionDefinition {
  id: string;
  label_key: string;
  description_key: string;
  risk: ActionRisk;
  parameters: ActionParameterDefinition[];
  keywords: string[];
  available: boolean;
  unavailable_reason?: string | null;
}

export interface ActionRequest {
  request_id: string;
  action_id: string;
  target_device?: string | null;
  parameters: Record<string, unknown>;
  origin: ActionOrigin;
  requested_by: string;
  confirmation_token?: string | null;
}

export interface ActionResult {
  request_id: string;
  action_id: string;
  status: ActionExecutionStatus;
  started_at: number;
  finished_at?: number | null;
  duration_ms?: number | null;
  output_summary?: string | null;
  error?: string | null;
  correlation_id: string;
}

export interface ConfirmationChallenge {
  token: string;
  expires_at: number;
  risk: ActionRisk;
}

export interface ExecuteActionResponse {
  status: ActionExecutionStatus;
  confirmation?: ConfirmationChallenge | null;
  result?: ActionResult | null;
  output?: Record<string, unknown> | null;
  error_code?: string | null;
}

export type WsEvent =
  | { type: 'TrafficUpdate'; data: TrafficSummary }
  | { type: 'SocketsUpdate'; data: SocketsPayload }
  | { type: 'LatencyUpdate'; data: LatencyTarget[] }
  | { type: 'PacketEvent'; data: CapturedPacket }
  | { type: 'SystemStatsUpdate'; data: SystemStats }
  | { type: 'ProcessesUpdate'; data: ProcessInfo[] }
  | { type: 'DisksUpdate'; data: DiskInfo[] }
  | { type: 'BatteryUpdate'; data: BatteryInfo | null }
  | { type: 'DevToolsUpdate'; data: DevToolInfo[] }
  | { type: 'WorkstationEvent'; data: WorkstationEvent };

export interface Claude5hBlockInfo {
  is_active: boolean;
  block_start_at: number;
  block_end_at: number;
  resets_in_seconds: number;
  current_tokens: number;
  current_cost_usd: number;
  request_count: number;
  burn_rate_tokens_per_min: number;
}

export interface TokenUsageSummary {
  total_input_tokens: number;
  total_output_tokens: number;
  total_cache_read_tokens: number;
  total_cache_write_tokens: number;
  total_reasoning_tokens: number;
  total_tokens: number;
  total_cost_usd: number;
  total_cost_cny: number;
  cache_savings_usd: number;
  cache_savings_cny: number;
  cache_hit_rate_pct: number;
  active_agents_count: number;
  total_sessions_count: number;
  total_requests_count: number;
  claude_5h_block?: Claude5hBlockInfo | null;
  last_scanned_at: number;
}

export interface TokenHeatmapDay {
  date: string;
  total_tokens: number;
  cost_usd: number;
  cost_cny: number;
  requests_count: number;
  level: number;
}

export interface TokenTrendPoint {
  label: string;
  timestamp: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

export interface TokenModelStats {
  model: string;
  display_name: string;
  provider: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_cny: number;
  percentage: number;
  requests_count: number;
}

export interface TokenAgentStats {
  agent_id: string;
  name: string;
  icon: string;
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_cny: number;
  percentage: number;
  sessions_count: number;
}

export interface TokenProjectStats {
  project_name: string;
  project_path?: string | null;
  total_tokens: number;
  cost_usd: number;
  cost_cny: number;
  percentage: number;
  requests_count: number;
}

export interface TokenSessionItem {
  id: string;
  client: string;
  session_id: string;
  project_name?: string | null;
  model: string;
  timestamp: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

export interface TokenAnalyticsResponse {
  summary: TokenUsageSummary;
  heatmap: TokenHeatmapDay[];
  trend_24h: TokenTrendPoint[];
  trend_7d: TokenTrendPoint[];
  trend_30d: TokenTrendPoint[];
  models: TokenModelStats[];
  agents: TokenAgentStats[];
  projects: TokenProjectStats[];
}

export interface TokenSessionsResponse {
  sessions: TokenSessionItem[];
  total_count: number;
}


// ----------------------------------------------------
// Shell Audit (environment + command inventory)
// ----------------------------------------------------

export interface LocalizedText {
  zh: string;
  en: string;
}

export interface ShellInventorySummary {
  total_env_vars: number;
  user_env_vars: number;
  runtime_env_vars: number;
  system_env_vars: number;
  other_env_vars: number;
  secret_env_vars: number;
  total_commands: number;
  described_commands: number;
  coverage_percent: number;
  shadowed_commands: number;
  total_builtins: number;
  path_dirs: number;
  unique_path_dirs: number;
  dead_path_dirs: number;
  duplicate_path_dirs: number;
  critical_findings: number;
  warning_findings: number;
  scan_duration_ms: number;
}

export interface ShellEnvVarRecord {
  name: string;
  display_value: string;
  raw_length: number;
  is_secret: boolean;
  scope: 'user' | 'runtime' | 'system' | 'other';
  source: string;
  category: string;
  description: LocalizedText;
}

export interface ShellPathDir {
  index: number;
  path: string;
  exists: boolean;
  duplicate_of?: number | null;
  command_count: number;
  origin: string;
}

export interface ShellCommandRecord {
  name: string;
  category: string;
  description: LocalizedText;
  description_source: 'curated' | 'whatis' | 'inferred';
  effective_path: string;
  all_paths: string[];
  shadow_count: number;
  source_kind: string;
  origin_detail: string;
  is_symlink: boolean;
  link_target?: string | null;
  is_builtin: boolean;
  is_macos_native: boolean;
}

export interface ShellFinding {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  title: LocalizedText;
  detail: LocalizedText;
  suggestion: LocalizedText;
  items: string[];
}

export interface ShellInventoryPayload {
  generated_at: string;
  shell: string;
  user: string;
  home: string;
  hostname: string;
  path_source: 'process' | 'login-shell';
  summary: ShellInventorySummary;
  env_vars: ShellEnvVarRecord[];
  path_dirs: ShellPathDir[];
  commands: ShellCommandRecord[];
  findings: ShellFinding[];
}

export interface ShellReportResponse {
  success: boolean;
  path?: string;
  size_bytes?: number;
  generated_at?: string;
  message?: string;
}
