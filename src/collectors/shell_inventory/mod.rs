//! Shell Audit collector.
//!
//! Produces a complete inventory of the login shell surface:
//!   * environment variables with source attribution, scope and masked values
//!   * every executable reachable through `$PATH`, with category, description,
//!     symlink target and "shadowed by an earlier directory" information
//!   * shell builtins, aliases and shell functions declared by the login shell
//!   * health findings (plaintext secrets, duplicated PATH entries, split
//!     Homebrew prefixes, conflicting rc definitions, dead directories)
//!
//! The payload is bilingual: descriptions ship as `{ zh, en }` pairs so the
//! frontend never has to hardcode copy.

pub mod dict;
pub mod report;

use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LocalizedText {
    pub zh: String,
    pub en: String,
}

impl LocalizedText {
    fn new(zh: &str, en: &str) -> Self {
        Self {
            zh: zh.to_string(),
            en: en.to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ShellSummary {
    pub total_env_vars: usize,
    pub user_env_vars: usize,
    pub runtime_env_vars: usize,
    pub system_env_vars: usize,
    pub other_env_vars: usize,
    pub secret_env_vars: usize,
    pub total_commands: usize,
    pub described_commands: usize,
    pub coverage_percent: f64,
    pub shadowed_commands: usize,
    pub total_builtins: usize,
    pub path_dirs: usize,
    pub unique_path_dirs: usize,
    pub dead_path_dirs: usize,
    pub duplicate_path_dirs: usize,
    pub critical_findings: usize,
    pub warning_findings: usize,
    pub scan_duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvVarRecord {
    pub name: String,
    /// Already masked when `is_secret` is true; truncated for huge values.
    pub display_value: String,
    pub raw_length: usize,
    pub is_secret: bool,
    /// `user` (declared in a dotfile), `runtime` (injected by an app/agent),
    /// `system` (terminal/OS) or `other`.
    pub scope: String,
    pub source: String,
    pub category: String,
    pub description: LocalizedText,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathDirRecord {
    pub index: usize,
    pub path: String,
    pub exists: bool,
    pub duplicate_of: Option<usize>,
    pub command_count: usize,
    pub origin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandRecord {
    pub name: String,
    pub category: String,
    pub description: LocalizedText,
    /// `curated` (hand-written dictionary), `whatis` (manpage synopsis) or
    /// `inferred` (category-level fallback, excluded from coverage).
    pub description_source: String,
    pub effective_path: String,
    pub all_paths: Vec<String>,
    pub shadow_count: usize,
    pub source_kind: String,
    pub origin_detail: String,
    pub is_symlink: bool,
    pub link_target: Option<String>,
    pub is_builtin: bool,
    /// True when the binary ships with macOS itself (Apple system volumes),
    /// not something installed later via Homebrew, npm or a user bin dir.
    #[serde(default)]
    pub is_macos_native: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InventoryFinding {
    pub code: String,
    pub severity: String,
    pub title: LocalizedText,
    pub detail: LocalizedText,
    pub suggestion: LocalizedText,
    pub items: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellInventoryPayload {
    pub generated_at: String,
    pub shell: String,
    pub user: String,
    pub home: String,
    pub hostname: String,
    /// `process` when the server process PATH was used, `login-shell` when the
    /// PATH had to be recovered from the interactive login shell.
    pub path_source: String,
    pub summary: ShellSummary,
    pub env_vars: Vec<EnvVarRecord>,
    pub path_dirs: Vec<PathDirRecord>,
    pub commands: Vec<CommandRecord>,
    pub findings: Vec<InventoryFinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportFile {
    pub path: String,
    pub size_bytes: u64,
    pub generated_at: String,
}

#[derive(Debug, Clone)]
struct RcDeclaration {
    name: String,
    value: String,
    source: String,
    line: usize,
    mode: u32,
}

#[derive(Debug, Clone)]
struct CommandHit {
    dir_index: usize,
    path: String,
    target: Option<String>,
    is_symlink: bool,
}

/// A command that only exists inside the interactive login shell.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ShellDef {
    name: String,
    /// `alias` or `function`.
    kind: &'static str,
    /// Alias expansion, or the file the function was defined in.
    target: String,
}

/// zsh snippet emitting aliases / functions in a machine-readable form. An
/// interactive login shell is required so rc files actually get loaded.
const SHELL_DEFS_SCRIPT: &str = r#"
zmodload zsh/parameter 2>/dev/null
for k in ${(k)aliases}; do
  v=${aliases[$k]}
  printf '__VD_ALIAS__\t%s\t%s\n' "$k" "${v//$'\n'/ }"
done
for k in ${(k)functions}; do
  s=${functions_source[$k]}
  printf '__VD_FUNC__\t%s\t%s\n' "$k" "${s//$'\n'/ }"
done
"#;

pub struct ShellInventoryCollector;

impl ShellInventoryCollector {
    /// Cached collection so repeated page switches do not rescan the disk.
    pub fn collect_cached(ttl: Duration) -> Arc<ShellInventoryPayload> {
        static CACHE: OnceLock<Mutex<Option<(Instant, Arc<ShellInventoryPayload>)>>> = OnceLock::new();
        let cache = CACHE.get_or_init(|| Mutex::new(None));
        if let Ok(guard) = cache.lock() {
            if let Some((at, payload)) = guard.as_ref() {
                if at.elapsed() < ttl {
                    return Arc::clone(payload);
                }
            }
        }
        let payload = Arc::new(Self::collect());
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((Instant::now(), Arc::clone(&payload)));
        }
        payload
    }

    pub fn collect() -> ShellInventoryPayload {
        let started = Instant::now();
        let home = std::env::var("HOME").unwrap_or_default();
        let user = std::env::var("USER").unwrap_or_else(|_| "user".to_string());
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let hostname = std::env::var("HOSTNAME").unwrap_or_else(|_| {
            Command::new("/bin/hostname")
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "localhost".to_string())
        });

        let declarations = scan_rc_declarations(&home);
        let decl_index = build_declaration_index(&declarations);

        // ---- Environment variables ----
        let mut raw_env: Vec<(String, String)> = Vec::new();
        for (k, v) in std::env::vars_os() {
            if let (Some(k), Some(v)) = (k.to_str(), v.to_str()) {
                raw_env.push((k.to_string(), v.to_string()));
            }
        }
        raw_env.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));

        let mut env_vars = Vec::with_capacity(raw_env.len());
        let mut user_count = 0usize;
        let mut runtime_count = 0usize;
        let mut system_count = 0usize;
        let mut other_count = 0usize;
        let mut secret_count = 0usize;

        for (name, value) in &raw_env {
            let decls = decl_index.get(name);
            let scope = env_scope(name, decls.is_some());
            let source = decls
                .and_then(|idx| idx.last())
                .map(|i| declarations[*i].source.clone())
                .unwrap_or_else(|| {
                    if scope == "runtime" {
                        "Runtime".to_string()
                    } else {
                        "Process Env".to_string()
                    }
                });
            let is_secret = is_secret_name(name) && value_is_sensitive(value);
            if is_secret {
                secret_count += 1;
            }
            match scope {
                "user" => user_count += 1,
                "runtime" => runtime_count += 1,
                "system" => system_count += 1,
                _ => other_count += 1,
            }
            let (category, description) = describe_env(name, scope);
            env_vars.push(EnvVarRecord {
                name: name.clone(),
                display_value: if is_secret {
                    mask_secret(value)
                } else {
                    truncate_value(value)
                },
                raw_length: value.chars().count(),
                is_secret,
                scope: scope.to_string(),
                source,
                category,
                description,
            });
        }

        // ---- PATH ----
        let (raw_dirs, path_source) = effective_path_dirs(&shell);
        let mut seen: HashMap<String, usize> = HashMap::new();
        let mut path_dirs: Vec<PathDirRecord> = Vec::new();
        let mut duplicate_path_dirs = 0usize;
        for (i, dir) in raw_dirs.iter().enumerate() {
            let key = normalize_dir(dir);
            let exists = Path::new(dir).is_dir();
            let duplicate_of = seen.get(&key).copied();
            if duplicate_of.is_some() {
                duplicate_path_dirs += 1;
            } else {
                seen.insert(key.clone(), i + 1);
            }
            path_dirs.push(PathDirRecord {
                index: i + 1,
                path: dir.clone(),
                exists,
                duplicate_of,
                command_count: 0,
                origin: path_origin(dir),
            });
        }

        // ---- Commands ----
        let (hits, counts) = scan_path_commands(&raw_dirs);
        for (i, count) in counts.iter().enumerate() {
            if let Some(record) = path_dirs.get_mut(i) {
                record.command_count = *count;
            }
        }

        let mut commands: Vec<CommandRecord> = Vec::with_capacity(hits.len() + 64);
        let mut shadowed_commands = 0usize;
        for (name, mut list) in hits {
            list.sort_by_key(|h| h.dir_index);
            let first = &list[0];
            let (category, description, description_source) =
                describe_command(&name, &first.path, dict_meta(&name));
            let shadow_count = list.len();
            if shadow_count > 1 {
                shadowed_commands += 1;
            }
            let link_target = first.target.clone();
            let origin_detail = origin_detail_of(&first.path, &link_target);
            commands.push(CommandRecord {
                name,
                category,
                description,
                description_source: description_source.to_string(),
                effective_path: first.path.clone(),
                all_paths: list.iter().map(|h| h.path.clone()).collect(),
                shadow_count,
                source_kind: source_kind(&first.path).to_string(),
                origin_detail,
                is_symlink: first.is_symlink,
                link_target,
                is_builtin: false,
                is_macos_native: is_macos_native_path(&first.path),
            });
        }

        let builtins = scan_shell_builtins(&shell);
        let builtin_total = builtins.len();
        for name in builtins {
            if commands.iter().any(|c| c.name == name) {
                continue;
            }
            let description = dict_meta(&name)
                .map(|m| LocalizedText::new(m.zh, m.en))
                .unwrap_or_else(|| {
                    LocalizedText::new("shell 内建命令，无需外部可执行文件", "Shell builtin, no external binary required")
                });
            commands.push(CommandRecord {
                name,
                category: "shell".to_string(),
                description,
                description_source: "curated".to_string(),
                effective_path: "shell".to_string(),
                all_paths: Vec::new(),
                shadow_count: 1,
                source_kind: "builtin".to_string(),
                origin_detail: "builtin".to_string(),
                is_symlink: false,
                link_target: None,
                is_builtin: true,
                is_macos_native: false,
            });
        }

        // ---- Aliases & shell functions ----
        // These live only in the interactive login shell, not on $PATH, yet
        // they are commands a user can type (e.g. `wb2api`, `nvm`).
        commands.extend(scan_shell_user_commands(&shell, &home));

        commands.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

        let described_commands = commands
            .iter()
            .filter(|c| c.description_source != "inferred")
            .count();
        let total_commands = commands.len();
        let coverage_percent = if total_commands == 0 {
            0.0
        } else {
            (described_commands as f64) * 100.0 / (total_commands as f64)
        };

        let dead_path_dirs = path_dirs.iter().filter(|p| !p.exists).count();

        // ---- Findings ----
        let findings = build_findings(
            &home,
            &declarations,
            &decl_index,
            &env_vars,
            &path_dirs,
            duplicate_path_dirs,
            shadowed_commands,
            &raw_dirs,
        );

        let critical_findings = findings.iter().filter(|f| f.severity == "critical").count();
        let warning_findings = findings.iter().filter(|f| f.severity == "warning").count();

        let unique_path_dirs = path_dirs.iter().filter(|p| p.duplicate_of.is_none()).count();

        ShellInventoryPayload {
            generated_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
            shell,
            user,
            home,
            hostname,
            path_source,
            summary: ShellSummary {
                total_env_vars: env_vars.len(),
                user_env_vars: user_count,
                runtime_env_vars: runtime_count,
                system_env_vars: system_count,
                other_env_vars: other_count,
                secret_env_vars: secret_count,
                total_commands,
                described_commands,
                coverage_percent: (coverage_percent * 10.0).round() / 10.0,
                shadowed_commands,
                total_builtins: builtin_total,
                path_dirs: path_dirs.len(),
                unique_path_dirs,
                dead_path_dirs,
                duplicate_path_dirs,
                critical_findings,
                warning_findings,
                scan_duration_ms: started.elapsed().as_millis() as u64,
            },
            env_vars,
            path_dirs,
            commands,
            findings,
        }
    }

    /// Renders the standalone searchable HTML report and writes it to disk.
    pub fn write_report(
        payload: &ShellInventoryPayload,
        locale: &str,
    ) -> std::io::Result<ReportFile> {
        let html = report::render(payload, locale);
        let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
        let file_name = format!("vibedesk-shell-audit-{}.html", stamp);
        let dir = report_output_dir();
        fs::create_dir_all(&dir)?;
        let path = dir.join(file_name);
        fs::write(&path, html.as_bytes())?;
        Ok(ReportFile {
            path: path.to_string_lossy().to_string(),
            size_bytes: html.len() as u64,
            generated_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        })
    }
}

fn report_output_dir() -> std::path::PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let downloads = Path::new(&home).join("Downloads");
        if downloads.is_dir() {
            return downloads;
        }
    }
    std::env::temp_dir()
}

// ---------------------------------------------------------------
// rc file parsing
// ---------------------------------------------------------------

fn scan_rc_declarations(home: &str) -> Vec<RcDeclaration> {
    if home.is_empty() {
        return Vec::new();
    }
    let mut declarations = Vec::new();
    let files = [
        ".zshenv",
        ".zprofile",
        ".zshrc",
        ".zlogin",
        ".bash_profile",
        ".bashrc",
        ".profile",
        ".config/secrets.env",
    ];
    for rel in files {
        let path = Path::new(home).join(rel);
        let content = match fs::read_to_string(&path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        let mode = fs::metadata(&path)
            .map(|m| m.permissions().mode() & 0o777)
            .unwrap_or(0o644);
        let display = format!("~/{}", rel);
        for (idx, raw_line) in content.lines().enumerate() {
            if let Some((name, value)) = parse_assignment(raw_line) {
                declarations.push(RcDeclaration {
                    name,
                    value,
                    source: display.clone(),
                    line: idx + 1,
                    mode,
                });
            }
        }
    }
    declarations
}

fn build_declaration_index(declarations: &[RcDeclaration]) -> HashMap<String, Vec<usize>> {
    let mut index: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, decl) in declarations.iter().enumerate() {
        index.entry(decl.name.clone()).or_default().push(i);
    }
    index
}

/// Parses a single shell assignment line. Deliberately conservative: only
/// records plain `KEY=value` / `export KEY=value` style declarations.
fn parse_assignment(raw_line: &str) -> Option<(String, String)> {
    let line = raw_line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }

    let mut body = line;
    for prefix in [
        "export ",
        "typeset -g ",
        "typeset -x ",
        "typeset ",
        "declare -x ",
        "declare ",
        "readonly ",
        "local ",
    ] {
        if let Some(stripped) = body.strip_prefix(prefix) {
            body = stripped.trim_start();
            break;
        }
    }

    let (key_raw, value_raw) = body.split_once('=')?;
    let key = key_raw.trim();
    if key.is_empty()
        || !key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
        || key.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true)
    {
        return None;
    }
    let value = normalize_value(value_raw.trim());
    Some((key.to_string(), value))
}

fn normalize_value(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }
    if let Some(rest) = raw.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return rest[..end].to_string();
        }
        return rest.to_string();
    }
    if let Some(rest) = raw.strip_prefix('\'') {
        if let Some(end) = rest.find('\'') {
            return rest[..end].to_string();
        }
        return rest.to_string();
    }
    if let Some(idx) = raw.find(" #") {
        return raw[..idx].trim().to_string();
    }
    raw.to_string()
}

// ---------------------------------------------------------------
// classification helpers
// ---------------------------------------------------------------

fn mask_secret(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    let len = chars.len();
    if len == 0 {
        return String::new();
    }
    if len <= 8 {
        return format!("•••••••• (len={})", len);
    }
    let head: String = chars.iter().take(3).collect();
    let tail: String = chars.iter().skip(len - 4).collect();
    format!("{}…{} (len={})", head, tail, len)
}

fn truncate_value(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= 180 {
        return value.to_string();
    }
    let head: String = chars.iter().take(180).collect();
    format!("{}… (len={})", head, chars.len())
}

fn is_secret_name(name: &str) -> bool {
    let upper = name.to_uppercase();
    const SAFE: [&str; 9] = [
        "SSH_AUTH_SOCK",
        "STARSHIP_SESSION_KEY",
        "TERM_SESSION_ID",
        "XPC_SERVICE_NAME",
        "SECURITYSESSIONID",
        "COLORTERM",
        "KEYBOARD",
        "KEYMAP",
        "GPG_AGENT_INFO",
    ];
    if SAFE.contains(&upper.as_str()) {
        return false;
    }
    upper.contains("API_KEY")
        || upper.contains("APIKEY")
        || upper.contains("TOKEN")
        || upper.contains("SECRET")
        || upper.contains("PASSWORD")
        || upper.contains("PASSWD")
        || upper.contains("CREDENTIAL")
        || upper.contains("PRIVATE_KEY")
        || upper.contains("_AUTH")
        || upper.ends_with("_KEY")
}

/// A credential-shaped name with a boolean/numeric flag value is a switch, not
/// a secret (`CODEBUDDY_API_KEY_HELPER_DISABLED=1`).
fn value_is_sensitive(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed == "0"
        || trimmed == "1"
        || trimmed.eq_ignore_ascii_case("true")
        || trimmed.eq_ignore_ascii_case("false")
        || trimmed.eq_ignore_ascii_case("yes")
        || trimmed.eq_ignore_ascii_case("no")
        || trimmed.eq_ignore_ascii_case("on")
        || trimmed.eq_ignore_ascii_case("off")
    {
        return false;
    }
    true
}

fn env_scope(name: &str, has_declaration: bool) -> &'static str {
    if has_declaration {
        return "user";
    }
    const RUNTIME_PREFIXES: [&str; 12] = [
        "CODEBUDDY_",
        "WORKBUDDY_",
        "CLIENT_INFO_",
        "WECOM_",
        "VSCODE_",
        "CLAUDE_",
        "CODEX_",
        "CURSOR_",
        "HERMES_",
        "OPENCLAW_",
        "AGENT_",
        "MCP_",
    ];
    if RUNTIME_PREFIXES.iter().any(|p| name.starts_with(p)) {
        return "runtime";
    }
    const SYSTEM_VARS: [&str; 30] = [
        "PATH",
        "HOME",
        "SHELL",
        "USER",
        "LOGNAME",
        "PWD",
        "OLDPWD",
        "SHLVL",
        "_",
        "TMPDIR",
        "LANG",
        "TERM",
        "TERM_PROGRAM",
        "TERM_PROGRAM_VERSION",
        "TERM_SESSION_ID",
        "COLORTERM",
        "SSH_AUTH_SOCK",
        "TZ",
        "COLUMNS",
        "LINES",
        "SECURITYSESSIONID",
        "XPC_SERVICE_NAME",
        "XPC_FLAGS",
        "COMMAND_MODE",
        "MANPATH",
        "INFOPATH",
        "DISPLAY",
        "LOGNAME_",
        "__CFBundleIdentifier",
        "__CF_USER_TEXT_ENCODING",
    ];
    if SYSTEM_VARS.contains(&name)
        || name.starts_with("LC_")
        || name.starts_with("__CF")
        || name.starts_with("XPC_")
    {
        return "system";
    }
    "other"
}

fn dict_meta(name: &str) -> Option<&'static dict::CmdMeta> {
    static INDEX: OnceLock<HashMap<&'static str, &'static dict::CmdMeta>> = OnceLock::new();
    let index = INDEX.get_or_init(|| {
        let mut map = HashMap::new();
        for meta in dict::COMMANDS {
            map.insert(meta.name, meta);
        }
        map
    });
    index.get(name).copied()
}

fn env_dict_meta(name: &str) -> Option<&'static dict::EnvMeta> {
    static INDEX: OnceLock<HashMap<&'static str, &'static dict::EnvMeta>> = OnceLock::new();
    let index = INDEX.get_or_init(|| {
        let mut map = HashMap::new();
        for meta in dict::ENV_VARS {
            map.insert(meta.name, meta);
        }
        map
    });
    index.get(name).copied()
}

fn describe_env(name: &str, scope: &str) -> (String, LocalizedText) {
    if let Some(meta) = env_dict_meta(name) {
        return (
            meta.category.to_string(),
            LocalizedText::new(meta.zh, meta.en),
        );
    }
    for prefix in dict::ENV_PREFIXES {
        if name.starts_with(prefix.prefix) {
            return (
                prefix.category.to_string(),
                LocalizedText::new(prefix.zh, prefix.en),
            );
        }
    }
    let upper = name.to_uppercase();
    if upper.contains("PROXY") {
        return (
            "network".to_string(),
            LocalizedText::new("代理相关配置项", "Proxy related setting"),
        );
    }
    if is_secret_name(name) {
        return (
            "secret".to_string(),
            LocalizedText::new(
                "疑似访问凭据，值已自动脱敏",
                "Looks like an access credential; value masked automatically",
            ),
        );
    }
    let description = match scope {
        "user" => LocalizedText::new("dotfile 中显式配置的变量", "Explicitly declared in a shell dotfile"),
        "runtime" => LocalizedText::new("应用或智能体运行时注入的变量", "Injected by an app or agent runtime"),
        "system" => LocalizedText::new("终端或系统提供的基础变量", "Provided by the terminal or the OS"),
        _ => LocalizedText::new("未收录的第三方变量", "Third-party variable with no known owner"),
    };
    let category = match scope {
        "user" => "custom",
        "runtime" => "runtime-env",
        "system" => "system",
        _ => "other",
    };
    (category.to_string(), description)
}

fn describe_command(
    name: &str,
    path: &str,
    meta: Option<&'static dict::CmdMeta>,
) -> (String, LocalizedText, &'static str) {
    let kind = source_kind(path);
    if let Some(meta) = meta {
        return (
            meta.category.to_string(),
            LocalizedText::new(meta.zh, meta.en),
            "curated",
        );
    }
    let (description, origin) = if let Some(desc) = whatis_lookup(name) {
        (LocalizedText::new(&desc, &desc), "whatis")
    } else {
        let fallback = match kind {
            "homebrew" => LocalizedText::new(
                "Homebrew 安装的命令行工具（无独立手册简介）",
                "Command installed by Homebrew (no standalone manual synopsis)",
            ),
            "npm" => LocalizedText::new(
                "npm/Node 全局包提供的命令",
                "Command shipped by an npm global package",
            ),
            "latex" => LocalizedText::new(
                "TeX Live / TinyTeX 提供的排版工具",
                "Typesetting tool shipped with TeX Live / TinyTeX",
            ),
            "perl" => LocalizedText::new(
                "Perl 发行版附带的工具",
                "Tool bundled with the Perl distribution",
            ),
            "java" => LocalizedText::new(
                "JDK 附带的 Java 工具链命令",
                "Java toolchain command bundled with the JDK",
            ),
            "system" => LocalizedText::new(
                "macOS / BSD 系统自带命令",
                "Built-in macOS / BSD system command",
            ),
            _ => LocalizedText::new("未收录说明的命令", "Command without a known description"),
        };
        (fallback, "inferred")
    };
    let category = match kind {
        "homebrew" => "homebrew",
        "npm" => "npm",
        "latex" => "latex",
        "perl" => "perl",
        "java" => "java",
        "system" => "system",
        "local" => "system",
        "builtin" => "shell",
        _ => "other",
    };
    (category.to_string(), description, origin)
}

/// Commands shipped with macOS itself, i.e. executables living on Apple's
/// read-only system volumes. `/usr/local` and everything under the user's home
/// are deliberately excluded: those are user-installed, not OS-provided.
///
/// Xcode Command Line Tools shims in `/usr/bin` (git, clang, ...) count as
/// native too, because Apple is the one installing them there.
fn is_macos_native_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.starts_with("/usr/bin/")
        || lower.starts_with("/bin/")
        || lower.starts_with("/usr/sbin/")
        || lower.starts_with("/sbin/")
        || lower.starts_with("/usr/libexec/")
        || lower.starts_with("/system/")
        || lower.starts_with("/library/apple/")
        || lower.contains("cryptex")
}

fn source_kind(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.contains("/cellar/") || lower.contains("homebrew") || lower.starts_with("/opt/homebrew") {
        "homebrew"
    } else if lower.contains("/node_modules/.bin")
        || lower.contains("/npm/")
        || lower.contains("/.bun/")
        || lower.contains("/pnpm")
        || lower.contains("/cli-connector-packages/")
    {
        "npm"
    } else if lower.contains("tinytex") || lower.contains("/texlive/") || lower.contains("/texmf") {
        "latex"
    } else if lower.contains("/perl") {
        "perl"
    } else if lower.contains("/java") || lower.contains("/jdk") {
        "java"
    } else if lower.starts_with("/usr/bin")
        || lower.starts_with("/bin/")
        || lower.starts_with("/usr/sbin")
        || lower.starts_with("/sbin/")
        || lower.starts_with("/system/")
        || lower.starts_with("/library/apple/")
    {
        "system"
    } else if lower.starts_with("/usr/local") {
        "system"
    } else if lower.starts_with("/applications/") || lower.contains("/.workbuddy/") {
        "agent"
    } else {
        "custom"
    }
}

fn path_origin(path: &str) -> String {
    let lower = path.to_lowercase();
    if lower.contains("cryptex") || lower.starts_with("/system/") {
        "system-cryptex".to_string()
    } else if lower.contains("/.workbuddy/") || lower.contains("/.codebuddy/") {
        "agent-runtime".to_string()
    } else {
        source_kind(path).to_string()
    }
}

fn normalize_dir(dir: &str) -> String {
    let trimmed = dir.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Resolves the PATH to audit.
///
/// When WorkBuddy/CodeBuddy or a launchd agent starts the backend, the process
/// PATH is a heavily augmented, duplicated list. When the binary is launched
/// from Finder it can be nearly empty. In the latter case we ask the login
/// shell for the PATH a human would actually get in a terminal.
fn effective_path_dirs(shell: &str) -> (Vec<String>, String) {
    let split = |raw: &str| -> Vec<String> {
        raw.split(':')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect()
    };

    let process_dirs = split(&std::env::var("PATH").unwrap_or_default());
    if process_dirs.len() >= 15 {
        return (process_dirs, "process".to_string());
    }

    let shell_bin = if Path::new(shell).exists() {
        shell.to_string()
    } else {
        "/bin/zsh".to_string()
    };
    let output = Command::new(&shell_bin)
        .args([
            "-ilc",
            "printf '__VIBEDESK_PATH__%s__VIBEDESK_END__' \"$PATH\"",
        ])
        .output();
    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout);
        if let Some(start) = text.find("__VIBEDESK_PATH__") {
            let rest = &text[start + "__VIBEDESK_PATH__".len()..];
            if let Some(end) = rest.find("__VIBEDESK_END__") {
                let login_dirs = split(&rest[..end]);
                if login_dirs.len() > process_dirs.len() {
                    return (login_dirs, "login-shell".to_string());
                }
            }
        }
    }
    (process_dirs, "process".to_string())
}

fn origin_detail_of(path: &str, link_target: &Option<String>) -> String {
    let candidate = link_target.as_deref().unwrap_or(path);
    let lower = candidate.to_lowercase();
    if let Some(idx) = lower.find("/cellar/") {
        let rest = &candidate[idx + "/cellar/".len()..];
        let mut parts = rest.split('/');
        let formula = parts.next().unwrap_or("");
        let version = parts.next().unwrap_or("");
        if !formula.is_empty() {
            return if version.is_empty() {
                format!("Homebrew · {}", formula)
            } else {
                format!("Homebrew · {} {}", formula, version)
            };
        }
    }
    if lower.contains("tinytex") {
        return "TinyTeX".to_string();
    }
    if lower.contains("/node_modules/.bin") {
        return "npm · local node_modules".to_string();
    }
    if lower.contains("/npm-global/") {
        return "npm · global".to_string();
    }
    if lower.contains("/.bun/") {
        return "Bun · global".to_string();
    }
    if lower.contains("/java") || lower.contains("/jdk") {
        return "JDK".to_string();
    }
    Path::new(path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

// ---------------------------------------------------------------
// PATH scanning
// ---------------------------------------------------------------

fn scan_path_commands(
    dirs: &[String],
) -> (BTreeMap<String, Vec<CommandHit>>, Vec<usize>) {
    let mut map: BTreeMap<String, Vec<CommandHit>> = BTreeMap::new();
    let mut counts = vec![0usize; dirs.len()];

    for (idx, dir) in dirs.iter().enumerate() {
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let name = match file_name.to_str() {
                Some(n) => n,
                None => continue,
            };
            if name.is_empty()
                || name.starts_with('.')
                || name.len() > 80
                || name.ends_with(".dylib")
                || name.ends_with(".so")
                || name.ends_with(".a")
            {
                continue;
            }
            if !name.chars().all(|c| c.is_ascii_graphic()) {
                continue;
            }
            let path = entry.path();
            let sym_meta = match fs::symlink_metadata(&path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            let is_symlink = sym_meta.file_type().is_symlink();
            let meta = match fs::metadata(&path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if !meta.is_file() || meta.permissions().mode() & 0o111 == 0 {
                continue;
            }
            let target = if is_symlink {
                fs::read_link(&path)
                    .ok()
                    .map(|p| p.to_string_lossy().to_string())
            } else {
                None
            };
            counts[idx] += 1;
            map.entry(name.to_string()).or_default().push(CommandHit {
                dir_index: idx,
                path: path.to_string_lossy().to_string(),
                target,
                is_symlink,
            });
        }
    }

    (map, counts)
}

fn scan_shell_builtins(shell: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let zsh = if Path::new(shell).exists() { shell } else { "/bin/zsh" };
    if let Ok(out) = Command::new(zsh)
        .args(["-c", "print -l ${(k)builtins}"])
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let name = line.trim();
                if !name.is_empty() && name.chars().all(|c| c.is_ascii_graphic()) {
                    names.push(name.to_string());
                }
            }
        }
    }
    if names.is_empty() {
        // Fallback keeps the tab useful when the shell shim is unavailable.
        names = [
            "alias", "bg", "cd", "command", "echo", "eval", "exec", "exit", "export", "fg",
            "getopts", "hash", "jobs", "kill", "printf", "pwd", "read", "readonly", "return",
            "set", "shift", "test", "times", "trap", "type", "ulimit", "umask", "unalias",
            "unset", "wait", "where", "which",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
    }
    names.sort();
    names.dedup();
    names
}

// ---------------------------------------------------------------
// Login shell aliases & functions
// ---------------------------------------------------------------

/// Parses the marker output of `SHELL_DEFS_SCRIPT`, ignoring startup noise
/// that rc files may print on stdout.
fn parse_shell_defs(text: &str) -> Vec<ShellDef> {
    let mut defs: Vec<ShellDef> = Vec::new();
    for line in text.lines() {
        let (rest, kind) = if let Some(rest) = line.strip_prefix("__VD_ALIAS__\t") {
            (rest, "alias")
        } else if let Some(rest) = line.strip_prefix("__VD_FUNC__\t") {
            (rest, "function")
        } else {
            continue;
        };
        let mut parts = rest.splitn(2, '\t');
        let name = parts.next().unwrap_or("").trim();
        let target = parts.next().unwrap_or("").trim().to_string();
        if name.is_empty() || name.len() > 80 || !name.chars().all(|c| c.is_ascii_graphic()) {
            continue;
        }
        // `_`-prefixed entries are completion helpers and `:` names are ZLE
        // widgets; neither is something a user types as a command.
        if kind == "function" && (name.starts_with('_') || name.contains(':')) {
            continue;
        }
        if defs.iter().any(|d| d.kind == kind && d.name == name) {
            continue;
        }
        defs.push(ShellDef {
            name: name.to_string(),
            kind,
            target,
        });
    }
    defs
}

fn shorten_home(path: &str, home: &str) -> String {
    if !home.is_empty() && path.starts_with(home) {
        format!("~{}", &path[home.len()..])
    } else {
        path.to_string()
    }
}

/// Finds the rc file line that declared an alias, e.g. `~/.zshrc:99`.
fn alias_definition_site(home: &str, name: &str) -> Option<String> {
    if home.is_empty() {
        return None;
    }
    for rel in [
        ".zshenv",
        ".zprofile",
        ".zshrc",
        ".zlogin",
        ".bash_profile",
        ".bashrc",
    ] {
        let path = Path::new(home).join(rel);
        let content = match fs::read_to_string(&path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        let display = format!("~/{}", rel);
        for (idx, raw) in content.lines().enumerate() {
            let line = raw.trim();
            if line.starts_with('#') {
                continue;
            }
            if let Some(rest) = line.strip_prefix("alias ") {
                if rest.trim_start().starts_with(&format!("{}=", name)) {
                    return Some(format!("{}:{}", display, idx + 1));
                }
            }
        }
    }
    None
}

/// Collects commands that exist only inside the interactive login shell.
/// `$PATH` scanning alone misses aliases (e.g. `wb2api`) and functions
/// (e.g. `nvm`), even though both are runnable terminal commands.
fn scan_shell_user_commands(shell: &str, home: &str) -> Vec<CommandRecord> {
    let zsh = if shell.ends_with("zsh") && Path::new(shell).exists() {
        shell
    } else {
        "/bin/zsh"
    };
    let out = match Command::new(zsh)
        .args(["-ilc", SHELL_DEFS_SCRIPT])
        .output()
    {
        Ok(o) => o,
        Err(_) => return Vec::new(),
    };
    let defs = parse_shell_defs(&String::from_utf8_lossy(&out.stdout));
    let mut records = Vec::with_capacity(defs.len());

    for def in defs {
        let (description, effective_path, origin_detail) = if def.kind == "alias" {
            let target = if def.target.is_empty() {
                "(empty alias)".to_string()
            } else {
                def.target.clone()
            };
            let site = alias_definition_site(home, &def.name)
                .unwrap_or_else(|| "~/.zshrc".to_string());
            (
                LocalizedText::new(
                    &format!("Shell 别名，展开为 {}", target),
                    &format!("Shell alias expanding to {}", target),
                ),
                target,
                site,
            )
        } else {
            let src = shorten_home(&def.target, home);
            if src.is_empty() {
                (
                    LocalizedText::new(
                        "Shell 函数（未记录定义位置）",
                        "Shell function (definition source unknown)",
                    ),
                    "shell".to_string(),
                    "shell".to_string(),
                )
            } else {
                (
                    LocalizedText::new(
                        &format!("Shell 函数，定义于 {}", src),
                        &format!("Shell function defined in {}", src),
                    ),
                    src.clone(),
                    src,
                )
            }
        };

        records.push(CommandRecord {
            name: def.name,
            category: def.kind.to_string(),
            description,
            description_source: "curated".to_string(),
            effective_path,
            all_paths: Vec::new(),
            shadow_count: 1,
            source_kind: def.kind.to_string(),
            origin_detail,
            is_symlink: false,
            link_target: None,
            is_builtin: false,
            is_macos_native: false,
        });
    }
    records
}

// ---------------------------------------------------------------
// whatis / apropos index
// ---------------------------------------------------------------

fn whatis_lookup(name: &str) -> Option<String> {
    let index = whatis_index();
    if let Some(desc) = index.get(name) {
        return Some(desc.clone());
    }
    // Versioned launchers (perldoc5.34, python3.13, pod2html5.34) inherit the
    // description of their unversioned sibling.
    let mut candidate = name;
    loop {
        let trimmed = candidate.trim_end_matches(|c: char| {
            c.is_ascii_digit() || c == '.' || c == '_'
        });
        if trimmed.is_empty() || trimmed.len() < 2 || trimmed == candidate {
            break;
        }
        if let Some(desc) = index.get(trimmed) {
            return Some(desc.clone());
        }
        candidate = trimmed;
    }
    None
}

fn whatis_index() -> &'static HashMap<String, String> {
    static INDEX: OnceLock<HashMap<String, String>> = OnceLock::new();
    INDEX.get_or_init(|| {
        if let Some(cached) = read_whatis_cache() {
            return cached;
        }
        let mut map = HashMap::new();
        if let Ok(out) = Command::new("/usr/bin/apropos").arg(".").output() {
            if out.status.success() {
                parse_whatis(&String::from_utf8_lossy(&out.stdout), &mut map);
            }
        }
        if map.is_empty() {
            if let Ok(out) = Command::new("/usr/bin/man").args(["-k", "."]).output() {
                parse_whatis(&String::from_utf8_lossy(&out.stdout), &mut map);
            }
        }
        if !map.is_empty() {
            write_whatis_cache(&map);
        }
        map
    })
}

fn parse_whatis(text: &str, map: &mut HashMap<String, String>) {
    for line in text.lines() {
        let (names_part, desc) = match line.rsplit_once(" - ") {
            Some(parts) => parts,
            None => continue,
        };
        let desc = desc.trim();
        if desc.is_empty() {
            continue;
        }
        for part in names_part.split(',') {
            let name = part
                .split('(')
                .next()
                .unwrap_or("")
                .trim()
                .trim_start_matches('[')
                .trim();
            if name.is_empty() || name.contains(' ') || name.len() > 64 {
                continue;
            }
            map.entry(name.to_string()).or_insert_with(|| desc.to_string());
        }
    }
}

fn whatis_cache_path() -> Option<std::path::PathBuf> {
    let home = std::env::var("HOME").ok()?;
    Some(
        Path::new(&home)
            .join(".cache")
            .join("vibedesk")
            .join("whatis.tsv"),
    )
}

fn read_whatis_cache() -> Option<HashMap<String, String>> {
    let path = whatis_cache_path()?;
    let meta = fs::metadata(&path).ok()?;
    let modified = meta.modified().ok()?;
    let age = SystemTime::now().duration_since(modified).ok()?;
    if age > Duration::from_secs(7 * 24 * 3600) {
        return None;
    }
    let content = fs::read_to_string(&path).ok()?;
    let mut map = HashMap::new();
    for line in content.lines() {
        if let Some((name, desc)) = line.split_once('\t') {
            if !name.is_empty() && !desc.is_empty() {
                map.insert(name.to_string(), desc.to_string());
            }
        }
    }
    if map.is_empty() {
        None
    } else {
        Some(map)
    }
}

fn write_whatis_cache(map: &HashMap<String, String>) {
    let Some(path) = whatis_cache_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let mut out = String::with_capacity(map.len() * 64);
    for (name, desc) in map {
        out.push_str(name);
        out.push('\t');
        out.push_str(desc);
        out.push('\n');
    }
    let _ = fs::write(path, out);
}

// ---------------------------------------------------------------
// findings
// ---------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn build_findings(
    home: &str,
    declarations: &[RcDeclaration],
    decl_index: &HashMap<String, Vec<usize>>,
    env_vars: &[EnvVarRecord],
    path_dirs: &[PathDirRecord],
    duplicate_path_dirs: usize,
    shadowed_commands: usize,
    raw_dirs: &[String],
) -> Vec<InventoryFinding> {
    let mut findings = Vec::new();

    // 1. Plaintext secrets inside world-readable dotfiles.
    let mut secret_items: Vec<String> = Vec::new();
    for decl in declarations {
        if is_secret_name(&decl.name) && !decl.value.trim().is_empty() && decl.mode & 0o077 != 0 {
            secret_items.push(format!(
                "{}:{}  {}  mode={:o}",
                decl.source, decl.line, decl.name, decl.mode
            ));
        }
    }
    if !secret_items.is_empty() {
        secret_items.sort();
        secret_items.dedup();
        findings.push(InventoryFinding {
            code: "secrets_plaintext".to_string(),
            severity: "critical".to_string(),
            title: LocalizedText::new(
                "dotfile 中存在明文密钥且权限过宽",
                "Plaintext secrets in world-readable dotfiles",
            ),
            detail: LocalizedText::new(
                &format!(
                    "在 shell 配置文件里发现 {} 处明文凭据，文件对同组或其他用户可读，任何本地进程都能直接读取。",
                    secret_items.len()
                ),
                &format!(
                    "Found {} plaintext credential declaration(s) in shell dotfiles that are readable by group or other users.",
                    secret_items.len()
                ),
            ),
            suggestion: LocalizedText::new(
                "把密钥外提到 ~/.config/secrets.env，执行 chmod 600，并在 ~/.zshrc 中 source 该文件；再从 dotfile 里删除明文值。",
                "Move secrets to ~/.config/secrets.env, chmod 600 it, source it from ~/.zshrc and delete the inline values.",
            ),
            items: secret_items,
        });
    }

    // 2. Duplicated PATH entries.
    if duplicate_path_dirs > 0 {
        let mut totals: BTreeMap<String, usize> = BTreeMap::new();
        for dir in path_dirs {
            *totals.entry(dir.path.clone()).or_insert(0) += 1;
        }
        let mut seen_reported: BTreeMap<String, bool> = BTreeMap::new();
        let mut items: Vec<String> = Vec::new();
        for dir in path_dirs {
            if dir.duplicate_of.is_none() {
                continue;
            }
            if seen_reported.insert(dir.path.clone(), true).is_some() {
                continue;
            }
            let total = totals.get(&dir.path).copied().unwrap_or(1);
            items.push(format!(
                "{}  ×{}  (first @#{})",
                dir.path,
                total,
                dir.duplicate_of.unwrap_or(0)
            ));
        }
        findings.push(InventoryFinding {
            code: "path_duplicates".to_string(),
            severity: "warning".to_string(),
            title: LocalizedText::new("$PATH 中存在重复目录", "$PATH contains duplicated directories"),
            detail: LocalizedText::new(
                &format!(
                    "共有 {} 条重复目录，越靠后的副本永远不会被命中，只会拖慢每次命令查找。",
                    duplicate_path_dirs
                ),
                &format!(
                    "{} duplicated entries; the later copies can never be reached and only slow down every command lookup.",
                    duplicate_path_dirs
                ),
            ),
            suggestion: LocalizedText::new(
                "在 dotfile 里用 typeset -U path 或去重函数（如 path+=(dir) 前先判断）避免重复追加。",
                "Use `typeset -U path` in zsh, or guard each append with a duplicate check.",
            ),
            items,
        });
    }

    // 3. Dead PATH directories.
    let dead: Vec<String> = path_dirs
        .iter()
        .filter(|d| !d.exists)
        .map(|d| format!("#{} {}", d.index, d.path))
        .collect();
    if !dead.is_empty() {
        findings.push(InventoryFinding {
            code: "path_missing".to_string(),
            severity: "warning".to_string(),
            title: LocalizedText::new("$PATH 指向不存在的目录", "$PATH points at missing directories"),
            detail: LocalizedText::new(
                &format!("{} 个目录已不存在，通常是卸载工具后遗留。", dead.len()),
                &format!("{} directories no longer exist, usually left behind after uninstalling a tool.", dead.len()),
            ),
            suggestion: LocalizedText::new(
                "从 dotfile 中移除这些路径，或改成条件追加（目录存在时才加入）。",
                "Remove them from your dotfiles or append them conditionally.",
            ),
            items: dead,
        });
    }

    // 4. Split Homebrew prefixes.
    let mut brew_prefixes: Vec<String> = Vec::new();
    if let Ok(prefix) = std::env::var("HOMEBREW_PREFIX") {
        if !prefix.trim().is_empty() {
            brew_prefixes.push(prefix);
        }
    }
    for dir in raw_dirs {
        let lower = dir.to_lowercase();
        if lower.contains("homebrew") || lower.starts_with("/opt/homebrew") {
            let prefix = if let Some(idx) = lower.find("/homebrew/") {
                dir[..idx + "/homebrew".len()].to_string()
            } else if lower.starts_with("/opt/homebrew") {
                "/opt/homebrew".to_string()
            } else {
                dir.clone()
            };
            if !brew_prefixes.iter().any(|p| normalize_dir(p) == normalize_dir(&prefix)) {
                brew_prefixes.push(prefix);
            }
        }
    }
    if brew_prefixes.len() > 1 {
        findings.push(InventoryFinding {
            code: "homebrew_split".to_string(),
            severity: "warning".to_string(),
            title: LocalizedText::new(
                "同时存在多套 Homebrew 前缀",
                "Multiple Homebrew prefixes detected",
            ),
            detail: LocalizedText::new(
                "HOMEBREW_PREFIX 与 PATH 中的 brew 目录不一致，导致 brew install 的落点和你实际调用的二进制不是同一套。",
                "HOMEBREW_PREFIX disagrees with the brew directories on PATH, so `brew install` and the binaries you actually run may live in different trees.",
            ),
            suggestion: LocalizedText::new(
                "只保留一套 Homebrew，把它对应的 bin 放到 PATH 最前，并让 HOMEBREW_PREFIX / HOMEBREW_CELLAR / HOMEBREW_REPOSITORY 指向同一目录。",
                "Keep a single Homebrew install, put its bin first on PATH, and point HOMEBREW_PREFIX / HOMEBREW_CELLAR / HOMEBREW_REPOSITORY at the same tree.",
            ),
            items: brew_prefixes,
        });
    }

    // 5. Same variable declared in several files with different values.
    let mut conflicts: Vec<String> = Vec::new();
    const PATH_LIKE: [&str; 9] = [
        "PATH", "MANPATH", "FPATH", "CDPATH", "INFOPATH", "PS1", "PROMPT", "LS_COLORS",
        "NODE_PATH",
    ];
    for (name, indexes) in decl_index {
        if indexes.len() < 2 || PATH_LIKE.contains(&name.as_str()) {
            continue;
        }
        let values: Vec<&str> = indexes
            .iter()
            .map(|i| declarations[*i].value.as_str())
            .collect();
        let first = values[0];
        if values.iter().any(|v| *v != first) {
            let sources: Vec<String> = indexes
                .iter()
                .map(|i| format!("{}:{}", declarations[*i].source, declarations[*i].line))
                .collect();
            conflicts.push(format!("{} → {}", name, sources.join(", ")));
        }
    }
    if !conflicts.is_empty() {
        conflicts.sort();
        findings.push(InventoryFinding {
            code: "env_conflicting_definitions".to_string(),
            severity: "warning".to_string(),
            title: LocalizedText::new(
                "同一变量在多个配置文件中重复定义",
                "Same variable defined in multiple dotfiles",
            ),
            detail: LocalizedText::new(
                "这些变量在不同文件里被赋了不同的值，最终生效的只是最后加载的那一份，排查问题时极易误判。",
                "These variables are assigned different values in several files; only the last one loaded wins, which makes debugging misleading.",
            ),
            suggestion: LocalizedText::new(
                "每个变量只保留一处定义，其余文件删除；共享配置抽到单独的 env 文件里 source。",
                "Keep exactly one definition per variable and `source` a shared env file instead of copy-pasting.",
            ),
            items: conflicts,
        });
    }

    // 6. Command shadowing (informational).
    if shadowed_commands > 0 {
        let mut items: Vec<String> = env_vars
            .iter()
            .filter(|v| v.name == "PATH")
            .map(|v| format!("PATH length: {} chars", v.raw_length))
            .collect();
        items.push(format!(
            "{} command names resolve to more than one directory",
            shadowed_commands
        ));
        findings.push(InventoryFinding {
            code: "command_shadowing".to_string(),
            severity: "info".to_string(),
            title: LocalizedText::new(
                "存在同名命令遮蔽",
                "Command name shadowing is present",
            ),
            detail: LocalizedText::new(
                "同名命令在多个目录中出现，实际生效的是 PATH 最靠前的那一个；这正是「为什么版本不对」的常见原因。",
                "Several command names exist in more than one directory. The earliest PATH entry wins — the usual cause of \"why is the version wrong\".",
            ),
            suggestion: LocalizedText::new(
                "在命令页按名称搜索目标命令，查看 ×N 徽标里的全部路径与真实生效路径。",
                "Search the command tab for the binary and inspect the ×N badge to see every path and which one wins.",
            ),
            items,
        });
    }

    // 7. Very long PATH (informational).
    if path_dirs.len() > 40 {
        findings.push(InventoryFinding {
            code: "path_too_long".to_string(),
            severity: "info".to_string(),
            title: LocalizedText::new("$PATH 目录数量偏多", "$PATH holds an unusually high number of directories"),
            detail: LocalizedText::new(
                &format!(
                    "当前 {} 条目录（去重后 {} 条）。每多一条，shell 补全与命令查找都要多 stat 一次。",
                    path_dirs.len(),
                    path_dirs.iter().filter(|p| p.duplicate_of.is_none()).count()
                ),
                &format!(
                    "{} entries ({} unique). Every extra entry costs one more stat during completion and lookup.",
                    path_dirs.len(),
                    path_dirs.iter().filter(|p| p.duplicate_of.is_none()).count()
                ),
            ),
            suggestion: LocalizedText::new(
                "删掉重复与失效目录，并把不常用的工具链改为按需加载。",
                "Drop duplicates and dead directories, and load niche toolchains on demand.",
            ),
            items: Vec::new(),
        });
    }

    let _ = home;
    findings
}

// ---------------------------------------------------------------
// tests
// ---------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_secrets_without_leaking_body() {
        let masked = mask_secret("gk_live_abcdefghijklmnop");
        assert!(masked.starts_with("gk_"));
        assert!(masked.contains("(len=24)"));
        assert!(!masked.contains("abcdefghij"));
    }

    #[test]
    fn short_secrets_are_fully_masked() {
        assert_eq!(mask_secret("abc123"), "•••••••• (len=6)");
    }

    #[test]
    fn parses_export_assignment_and_strips_quotes() {
        assert_eq!(
            parse_assignment("export FOO=\"bar baz\""),
            Some(("FOO".to_string(), "bar baz".to_string()))
        );
        assert_eq!(
            parse_assignment("BAR=plain # comment"),
            Some(("BAR".to_string(), "plain".to_string()))
        );
        assert_eq!(parse_assignment("# export HIDDEN=1"), None);
        assert_eq!(parse_assignment("INVALID LINE"), None);
    }

    #[test]
    fn classifies_scopes() {
        assert_eq!(env_scope("PATH", false), "system");
        assert_eq!(env_scope("CODEBUDDY_SANDBOX_BROKER_TRACE_ID", false), "runtime");
        assert_eq!(env_scope("GETNOTE_API_KEY", true), "user");
    }

    #[test]
    fn detects_secret_names() {
        assert!(is_secret_name("GETNOTE_API_KEY"));
        assert!(is_secret_name("IMA_OPENAPI_APIKEY"));
        assert!(!is_secret_name("SSH_AUTH_SOCK"));
        assert!(!is_secret_name("PATH"));
    }

    #[test]
    fn resolves_homebrew_origin_detail() {
        let detail = origin_detail_of(
            "/opt/homebrew/bin/rg",
            &Some("/opt/homebrew/Cellar/ripgrep/14.1.0/bin/rg".to_string()),
        );
        assert_eq!(detail, "Homebrew · ripgrep 14.1.0");
    }

    #[test]
    fn command_scan_finds_at_least_one_binary() {
        let dirs = vec!["/bin".to_string(), "/usr/bin".to_string()];
        let (hits, counts) = scan_path_commands(&dirs);
        assert!(hits.contains_key("ls"));
        assert!(counts[0] > 0);
    }

    #[test]
    fn payload_is_consistent() {
        let payload = ShellInventoryCollector::collect();
        assert!(!payload.env_vars.is_empty());
        assert!(payload.summary.total_commands > 0);
        assert!(payload.summary.coverage_percent <= 100.0);
        assert!(payload.commands.iter().any(|c| c.is_macos_native));
        assert!(payload.commands.iter().any(|c| !c.is_macos_native));
    }

    #[test]
    fn parses_login_shell_aliases_and_functions() {
        let text = concat!(
            "Last login: today on ttys001\n",
            "__VD_ALIAS__\twb2api\t/Users/me/wb2api-panel/ctl.sh\n",
            "__VD_FUNC__\tnvm\t/Users/me/.nvm/nvm.sh\n",
            "__VD_FUNC__\t_git\t/usr/share/zsh/functions/_git\n",
        );
        let defs = parse_shell_defs(text);
        assert_eq!(defs.len(), 2);
        assert_eq!(defs[0].name, "wb2api");
        assert_eq!(defs[0].kind, "alias");
        assert_eq!(defs[0].target, "/Users/me/wb2api-panel/ctl.sh");
        assert_eq!(defs[1].name, "nvm");
        assert_eq!(defs[1].kind, "function");
        assert_eq!(defs[1].target, "/Users/me/.nvm/nvm.sh");
    }

    #[test]
    fn login_shell_parser_filters_helpers_and_duplicates() {
        let text = concat!(
            "__VD_FUNC__\tazhw:zle-update\t\n",
            "__VD_FUNC__\t_helper\t\n",
            "__VD_ALIAS__\tbad name\tnoop\n",
            "__VD_ALIAS__\tll\tls -la\n",
            "__VD_ALIAS__\tll\tls -la\n",
        );
        let defs = parse_shell_defs(text);
        assert_eq!(defs.len(), 1);
        assert_eq!(defs[0].name, "ll");
        assert_eq!(defs[0].target, "ls -la");
    }

    #[test]
    fn shortens_home_directory_in_function_sources() {
        assert_eq!(
            shorten_home("/Users/me/.nvm/nvm.sh", "/Users/me"),
            "~/.nvm/nvm.sh"
        );
        assert_eq!(
            shorten_home("/usr/share/zsh/functions/_git", "/Users/me"),
            "/usr/share/zsh/functions/_git"
        );
    }

    #[test]
    fn identifies_macos_shipped_commands_by_path() {
        assert!(is_macos_native_path("/usr/bin/ls"));
        assert!(is_macos_native_path("/bin/zsh"));
        assert!(is_macos_native_path("/usr/sbin/diskutil"));
        assert!(is_macos_native_path("/sbin/mount"));
        assert!(is_macos_native_path("/usr/libexec/PlistBuddy"));
        assert!(is_macos_native_path("/System/Cryptexes/App/usr/bin/git"));
        assert!(is_macos_native_path("/Library/Apple/usr/bin/foo"));
        assert!(!is_macos_native_path("/usr/local/bin/foo"));
        assert!(!is_macos_native_path("/opt/homebrew/bin/rg"));
        assert!(!is_macos_native_path("/Users/me/.local/bin/hermes"));
        assert!(!is_macos_native_path("shell"));
    }
}
