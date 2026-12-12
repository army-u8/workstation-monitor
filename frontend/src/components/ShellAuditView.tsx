import { For, Show, createEffect, createMemo, createSignal, onMount } from 'solid-js';
import type { Component, JSX } from 'solid-js';
import {
  copyToClipboard,
  exportShellInventoryReportApi,
  fetchShellInventoryApi,
  isExportingShellReport,
  isLoadingShellInventory,
  shellInventory,
} from '../services/store';
import {
  ChevronDownIcon,
  CopyIcon,
  PackageIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  SuccessIcon,
  TerminalIcon,
  WarningIcon,
} from './Icons';
import { Badge, Button, Input } from './ui';
import { locale, t } from '../i18n';
import type {
  LocalizedText,
  ShellCommandRecord,
  ShellEnvVarRecord,
  ShellFinding,
  ShellPathDir,
} from '../types';

const ENV_PAGE_SIZE = 120;
const CMD_PAGE_SIZE = 200;
const PATH_PAGE_SIZE = 80;

type Severity = 'critical' | 'warning' | 'info';
const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

export const ShellAuditView: Component = () => {
  const [envQuery, setEnvQuery] = createSignal('');
  const [cmdQuery, setCmdQuery] = createSignal('');
  const [pathQuery, setPathQuery] = createSignal('');
  const [findingQuery, setFindingQuery] = createSignal('');
  const [envScope, setEnvScope] = createSignal('ALL');
  const [envCategory, setEnvCategory] = createSignal('ALL');
  const [onlySecrets, setOnlySecrets] = createSignal(false);
  const [cmdCategory, setCmdCategory] = createSignal('ALL');
  const [pathFilter, setPathFilter] = createSignal('ALL');
  const [findingSeverity, setFindingSeverity] = createSignal('ALL');
  const [revealed, setRevealed] = createSignal<Record<string, boolean>>({});
  const [openFindings, setOpenFindings] = createSignal<Record<string, boolean>>({});
  const [envOpen, setEnvOpen] = createSignal(false);
  const [cmdOpen, setCmdOpen] = createSignal(false);
  const [pathOpen, setPathOpen] = createSignal(false);
  const [railSelected, setRailSelected] = createSignal<number | null>(null);
  const [envLimit, setEnvLimit] = createSignal(ENV_PAGE_SIZE);
  const [cmdLimit, setCmdLimit] = createSignal(CMD_PAGE_SIZE);
  const [pathLimit, setPathLimit] = createSignal(PATH_PAGE_SIZE);

  onMount(() => {
    fetchShellInventoryApi();
  });

  const data = () => shellInventory();
  const summary = () => data()?.summary;

  // Critical findings read as evidence by default: they arrive expanded,
  // everything else stays collapsed until the user asks for it.
  createEffect(() => {
    const findings = data()?.findings;
    if (!findings) return;
    setOpenFindings((prev) => {
      const next = { ...prev };
      for (const item of findings) {
        if (item.severity === 'critical' && prev[item.code] === undefined) {
          next[item.code] = true;
        }
      }
      return next;
    });
  });

  const lt = (text?: LocalizedText | null) => {
    if (!text) return '';
    return locale() === 'en' ? text.en || text.zh : text.zh || text.en;
  };

  const categoryLabel = (category: string) =>
    t().shellAudit.cmdCategories[category] || category;
  const envCategoryLabel = (category: string) =>
    t().shellAudit.envCategories[category] || category;
  const scopeLabel = (scope: string) => t().shellAudit.scopes[scope] || scope;
  const severityLabel = (severity: string) =>
    t().shellAudit.severities[severity] || severity;

  const matches = (haystack: (string | undefined)[], query: string) => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    const hay = haystack.filter(Boolean).join(' ').toLowerCase();
    return tokens.every((token) => hay.includes(token));
  };

  // ------------------------------------------------------------------
  // Verdict
  // ------------------------------------------------------------------
  const verdict = createMemo(() => {
    const s = summary();
    if (!s) return null;
    if (s.critical_findings > 0) {
      return {
        tone: 'danger' as const,
        text: t().shellAudit.verdictCritical.replace(
          '{count}',
          String(s.critical_findings),
        ),
      };
    }
    if (s.warning_findings > 0) {
      return {
        tone: 'warning' as const,
        text: t().shellAudit.verdictWarning.replace(
          '{count}',
          String(s.warning_findings),
        ),
      };
    }
    return { tone: 'success' as const, text: t().shellAudit.verdictOk };
  });

  const verdictClass = createMemo(() => {
    switch (verdict()?.tone) {
      case 'danger':
        return 'text-status-danger';
      case 'warning':
        return 'text-status-warning';
      default:
        return 'text-status-success';
    }
  });

  const orderedFindings = createMemo(() => {
    const list = data()?.findings || [];
    return [...list].sort(
      (a, b) => SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity],
    );
  });

  // ------------------------------------------------------------------
  // Environment panel
  // ------------------------------------------------------------------
  const envCategories = createMemo(() => {
    const set = new Set<string>();
    for (const item of data()?.env_vars || []) set.add(item.category);
    return ['ALL', ...Array.from(set).sort()];
  });

  const filteredEnv = createMemo(() => {
    const list = data()?.env_vars || [];
    return list.filter((item: ShellEnvVarRecord) => {
      if (envScope() !== 'ALL' && item.scope !== envScope()) return false;
      if (envCategory() !== 'ALL' && item.category !== envCategory()) return false;
      if (onlySecrets() && !item.is_secret) return false;
      return matches(
        [item.name, item.display_value, item.source, item.category, lt(item.description)],
        envQuery(),
      );
    });
  });

  // ------------------------------------------------------------------
  // Commands panel
  // ------------------------------------------------------------------
  const cmdCategories = createMemo(() => {
    const set = new Set<string>();
    for (const item of data()?.commands || []) set.add(item.category);
    // 'builtin' and 'macos-native' are source-based views that cut across
    // the functional categories, so they are offered as extra chips.
    return ['ALL', 'builtin', 'macos-native', ...Array.from(set).sort()];
  });

  const filteredCommands = createMemo(() => {
    const list = data()?.commands || [];
    return list.filter((item: ShellCommandRecord) => {
      if (cmdCategory() === 'builtin') {
        if (!item.is_builtin) return false;
      } else if (cmdCategory() === 'macos-native') {
        if (!item.is_macos_native) return false;
      } else if (cmdCategory() !== 'ALL' && item.category !== cmdCategory()) {
        return false;
      }
      return matches(
        [
          item.name,
          item.effective_path,
          item.category,
          item.origin_detail,
          lt(item.description),
        ],
        cmdQuery(),
      );
    });
  });

  // ------------------------------------------------------------------
  // PATH panel + rail
  // ------------------------------------------------------------------
  const pathFilters = createMemo(() => [
    { id: 'ALL', label: t().shellAudit.allCategories },
    { id: 'UNIQUE', label: t().shellAudit.pathUnique },
    { id: 'DUPLICATE', label: t().shellAudit.pathDuplicate },
    { id: 'MISSING', label: t().shellAudit.pathMissing },
  ]);

  const railState = (item: ShellPathDir) => {
    if (!item.exists) return 'missing';
    if (item.duplicate_of) return 'duplicate';
    return 'normal';
  };

  const railCounts = createMemo(() => {
    const list = data()?.path_dirs || [];
    let normal = 0;
    let duplicate = 0;
    let missing = 0;
    for (const item of list) {
      const state = railState(item);
      if (state === 'missing') missing += 1;
      else if (state === 'duplicate') duplicate += 1;
      else normal += 1;
    }
    return { normal, duplicate, missing };
  });

  const railClass = (state: string, selected: boolean) => {
    const base =
      'h-6 min-w-1.5 flex-1 rounded-[3px] cursor-pointer transition-all duration-150 border';
    if (selected) return `${base} border-accent bg-accent/30`;
    switch (state) {
      case 'missing':
        return `${base} border-transparent bg-[var(--status-danger-bg)] hover:border-[var(--status-danger)]`;
      case 'duplicate':
        return `${base} border-transparent bg-[var(--status-warning-bg)] hover:border-[var(--status-warning)]`;
      default:
        return `${base} border-border-subtle bg-bg-subtle hover:border-accent`;
    }
  };

  const filteredPaths = createMemo(() => {
    const list = data()?.path_dirs || [];
    return list.filter((item: ShellPathDir) => {
      if (pathFilter() === 'DUPLICATE' && !item.duplicate_of) return false;
      if (pathFilter() === 'MISSING' && item.exists) return false;
      if (pathFilter() === 'UNIQUE' && item.duplicate_of) return false;
      return matches([item.path, item.origin], pathQuery());
    });
  });

  const selectRailSlot = (index: number) => {
    if (railSelected() === index) {
      setRailSelected(null);
      return;
    }
    setRailSelected(index);
    setPathOpen(true);
    setPathFilter('ALL');
    setPathQuery('');
    queueMicrotask(() => {
      document
        .getElementById(`path-dir-${index}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  // ------------------------------------------------------------------
  // Findings panel
  // ------------------------------------------------------------------
  const filteredFindings = createMemo(() => {
    return orderedFindings().filter((item: ShellFinding) => {
      if (findingSeverity() !== 'ALL' && item.severity !== findingSeverity()) return false;
      return matches(
        [lt(item.title), lt(item.detail), lt(item.suggestion), ...item.items],
        findingQuery(),
      );
    });
  });

  const toggleReveal = (name: string) =>
    setRevealed((prev) => ({ ...prev, [name]: !prev[name] }));

  const toggleFinding = (code: string) =>
    setOpenFindings((prev) => ({ ...prev, [code]: !prev[code] }));

  const severityVariant = (severity: string) =>
    severity === 'critical' ? 'destructive' : severity === 'warning' ? 'warning' : 'info';

  const scopeVariant = (scope: string) =>
    scope === 'user' ? 'success' : scope === 'runtime' ? 'info' : 'secondary';

  // ------------------------------------------------------------------
  // Collapsible section shell
  // ------------------------------------------------------------------
  const InventorySection: Component<{
    open: boolean;
    onToggle: () => void;
    title: string;
    meta: string;
    children?: JSX.Element;
  }> = (props) => (
    <section class="glass-card overflow-hidden">
      <button
        type="button"
        class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-bg-subtle/60"
        onClick={() => props.onToggle()}
      >
        <ChevronDownIcon
          class="h-4 w-4 shrink-0 text-text-muted transition-transform"
          classList={{ 'rotate-180': props.open }}
        />
        <span class="text-sm font-bold text-text-primary">{props.title}</span>
        <span class="text-xs text-text-muted">{props.meta}</span>
      </button>
      <Show when={props.open}>
        <div class="border-t border-border-subtle px-4 py-3">{props.children}</div>
      </Show>
    </section>
  );

  return (
    <div class="flex flex-col gap-4" aria-label={t().shellAudit.title}>
      {/* ------------------------- Verdict header ------------------------- */}
      <div class="hud-box flex flex-col gap-3 p-4 shadow-lg bg-bg-surface/90">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/15 text-accent border border-accent/20">
              <ShieldIcon class="h-4.5 w-4.5" />
            </span>
            <div>
              <h1 class="text-base font-bold text-text-primary m-0 tracking-tight">
                {t().shellAudit.title}
              </h1>
              <p class="text-xs text-text-muted m-0 mt-0.5 font-mono">
                <Show when={data()}>
                  {data()?.user}@{data()?.hostname} · {data()?.shell}
                  <Show when={data()?.path_source === 'login-shell'}>
                    {' · '}
                    {t().shellAudit.pathFromLoginShell}
                  </Show>
                </Show>
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => fetchShellInventoryApi(true)}
              disabled={isLoadingShellInventory()}
              loading={isLoadingShellInventory()}
            >
              <RefreshIcon
                class="h-3.5 w-3.5"
                classList={{ 'animate-spin': isLoadingShellInventory() }}
              />
              <span>{t().shellAudit.refresh}</span>
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => exportShellInventoryReportApi()}
              disabled={isExportingShellReport() || !data()}
              loading={isExportingShellReport()}
            >
              <PackageIcon class="h-3.5 w-3.5" />
              <span>{t().shellAudit.exportReport}</span>
            </Button>
          </div>
        </div>

        {/* Verdict line + inline metrics — one continuous row, no stat cards */}
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
          <Show
            when={verdict()}
            fallback={
              <span class="text-sm font-bold text-text-muted font-mono">
                {t().shellAudit.scanning}
              </span>
            }
          >
            <div
              class={`flex items-center gap-2 text-sm font-bold ${verdictClass()}`}
            >
              <Show
                when={verdict()!.tone !== 'success'}
                fallback={<SuccessIcon class="h-4 w-4" />}
              >
                <WarningIcon class="h-4 w-4" />
              </Show>
              {verdict()!.text}
            </div>
          </Show>

          <Show when={summary()}>
            <div class="flex flex-wrap items-center divide-x divide-border-subtle">
              <Metric
                value={summary()!.total_env_vars}
                label={t().shellAudit.metricEnv}
              />
              <Metric
                value={summary()!.total_commands}
                label={t().shellAudit.metricCommands}
              />
              <Metric
                value={`${summary()!.coverage_percent}%`}
                label={t().shellAudit.metricCoverage}
              />
              <Metric
                value={summary()!.shadowed_commands}
                label={t().shellAudit.metricShadowed}
                tone={
                  summary()!.shadowed_commands > 0 ? ('warning' as const) : undefined
                }
              />
              <Metric
                value={summary()!.path_dirs}
                label={t().shellAudit.metricPath}
                tone={
                  summary()!.duplicate_path_dirs + summary()!.dead_path_dirs > 0
                    ? ('warning' as const)
                    : undefined
                }
              />
            </div>
          </Show>
        </div>
      </div>

      {/* --------------------------- Findings ---------------------------- */}
      <Show when={data()}>
        <section class="glass-card p-4 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-text-primary m-0">
              {t().shellAudit.tabFindings}
            </h2>
            <div class="flex flex-wrap items-center gap-1.5">
              <For each={['ALL', 'critical', 'warning', 'info']}>
                {(severity) => (
                  <Button
                    type="button"
                    size="sm"
                    variant={findingSeverity() === severity ? 'default' : 'ghost'}
                    class="h-7 text-[11px]"
                    onClick={() => setFindingSeverity(severity)}
                  >
                    {severity === 'ALL'
                      ? t().shellAudit.allSeverities
                      : severityLabel(severity)}
                  </Button>
                )}
              </For>
              <div class="relative w-52">
                <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                <Input
                  type="text"
                  placeholder={t().shellAudit.searchFindings}
                  value={findingQuery()}
                  onInput={(e) => setFindingQuery(e.currentTarget.value)}
                  class="pl-8 w-full text-xs h-8"
                />
              </div>
            </div>
          </div>

          <Show
            when={filteredFindings().length > 0}
            fallback={
              <div class="flex flex-col items-center gap-2 py-8 text-text-muted">
                <SuccessIcon class="h-6 w-6 text-status-success" />
                <span class="text-sm">{t().shellAudit.noFindings}</span>
              </div>
            }
          >
            <div class="flex flex-col gap-1.5">
              <For each={filteredFindings()}>
                {(item) => {
                  const expanded = () => Boolean(openFindings()[item.code]);
                  return (
                    <div
                      class="glass-card-subtle overflow-hidden transition-colors hover:border-border-hover"
                      classList={{ 'border-border-hover': expanded() }}
                    >
                      <button
                        type="button"
                        class="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-bg-subtle/60"
                        onClick={() => toggleFinding(item.code)}
                      >
                        <Badge variant={severityVariant(item.severity)} size="sm">
                          {severityLabel(item.severity)}
                        </Badge>
                        <span class="text-[13px] font-bold text-text-primary flex-1 min-w-0">
                          {lt(item.title)}
                        </span>
                        <Show when={item.items.length > 0}>
                          <span class="font-mono text-[11px] text-text-muted tabular-nums shrink-0">
                            ×{item.items.length}
                          </span>
                        </Show>
                        <span class="hidden sm:inline ml-auto font-mono text-[10px] text-text-muted shrink-0">
                          {item.code}
                        </span>
                        <ChevronDownIcon
                          class="h-3.5 w-3.5 shrink-0 text-text-muted transition-transform"
                          classList={{ 'rotate-180': expanded() }}
                        />
                      </button>
                      <Show when={expanded()}>
                        <div class="border-t border-border-subtle px-3 py-2.5">
                          <p class="m-0 text-[13px] text-text-secondary leading-relaxed">
                            {lt(item.detail)}
                          </p>
                          <Show when={item.items.length > 0}>
                            <ul class="mt-2 mb-0 pl-4 space-y-1">
                              <For each={item.items}>
                                {(entry) => (
                                  <li class="font-mono text-xs text-text-primary break-all leading-relaxed">
                                    {entry}
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                          <div class="mt-2.5 rounded-md bg-accent/8 px-3 py-2">
                            <span class="text-[11px] font-bold text-accent mr-2">
                              {t().shellAudit.suggestion}
                            </span>
                            <span class="text-[13px] text-text-primary">
                              {lt(item.suggestion)}
                            </span>
                          </div>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </section>
      </Show>

      {/* ------------------------ PATH chain rail ------------------------ */}
      <Show when={data()}>
        <section class="glass-card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-text-primary m-0">
              {t().shellAudit.railTitle}
            </h2>
            <span class="font-mono text-[11px] text-text-muted">
              {t().shellAudit.railLegend
                .replace('{normal}', String(railCounts().normal))
                .replace('{dup}', String(railCounts().duplicate))
                .replace('{dead}', String(railCounts().missing))}
            </span>
          </div>

          {/* Signature move: the ordered $PATH as one segmented strip */}
          <div class="flex gap-[3px]" role="listbox" aria-label={t().shellAudit.railTitle}>
            <For each={data()?.path_dirs || []}>
              {(item) => (
                <div
                  class={railClass(railState(item), railSelected() === item.index)}
                  role="option"
                  aria-selected={railSelected() === item.index}
                  title={`#${item.index}  ${item.path}`}
                  onClick={() => selectRailSlot(item.index)}
                />
              )}
            </For>
          </div>
          <p class="m-0 text-[11px] text-text-muted">{t().shellAudit.railHint}</p>

          <Show when={pathOpen()}>
            <div class="space-y-2.5 border-t border-border-subtle pt-3">
              <div class="flex flex-wrap items-center gap-1.5">
                <For each={pathFilters()}>
                  {(option) => (
                    <Button
                      type="button"
                      size="sm"
                      variant={pathFilter() === option.id ? 'default' : 'ghost'}
                      class="h-7 text-[11px]"
                      onClick={() => {
                        setPathFilter(option.id);
                        setPathLimit(PATH_PAGE_SIZE);
                      }}
                    >
                      {option.label}
                    </Button>
                  )}
                </For>
                <div class="relative ml-auto w-56">
                  <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                  <Input
                    type="text"
                    placeholder={t().shellAudit.searchPath}
                    value={pathQuery()}
                    onInput={(e) => {
                      setPathQuery(e.currentTarget.value);
                      setPathLimit(PATH_PAGE_SIZE);
                    }}
                    class="pl-8 w-full text-xs h-8"
                  />
                </div>
              </div>

              <div class="flex flex-col gap-1">
                <For each={filteredPaths().slice(0, pathLimit())}>
                  {(item) => (
                    <div
                      id={`path-dir-${item.index}`}
                      class="glass-card-subtle flex flex-wrap items-center gap-2 px-3 py-2 transition-colors"
                      classList={{
                        'border-accent bg-accent/8':
                          railSelected() === item.index,
                      }}
                    >
                      <span class="font-mono text-[11px] text-text-muted w-9 tabular-nums shrink-0">
                        #{item.index}
                      </span>
                      <code class="font-mono text-xs text-text-primary break-all flex-1">
                        {item.path}
                      </code>
                      <Show when={!item.exists}>
                        <Badge variant="destructive" size="sm">
                          {t().shellAudit.pathMissing}
                        </Badge>
                      </Show>
                      <Show when={item.duplicate_of}>
                        <Badge variant="warning" size="sm">
                          {t().shellAudit.pathDuplicateOf.replace(
                            '{index}',
                            String(item.duplicate_of),
                          )}
                        </Badge>
                      </Show>
                      <Badge variant="secondary" size="sm">
                        {categoryLabel(item.origin)}
                      </Badge>
                      <span class="font-mono text-[11px] text-text-muted tabular-nums shrink-0">
                        {t().shellAudit.commandsInDir.replace(
                          '{count}',
                          String(item.command_count),
                        )}
                      </span>
                    </div>
                  )}
                </For>
              </div>

              <Show when={filteredPaths().length > pathLimit()}>
                <Button
                  type="button"
                  variant="ghost"
                  class="w-full h-8 text-xs"
                  onClick={() => setPathLimit(pathLimit() + PATH_PAGE_SIZE)}
                >
                  {t().shellAudit.loadMore.replace(
                    '{count}',
                    String(filteredPaths().length - pathLimit()),
                  )}
                </Button>
              </Show>
              <Show when={data() && filteredPaths().length === 0}>
                <div class="py-6 text-center text-xs text-text-muted font-mono">
                  {t().shellAudit.empty}
                </div>
              </Show>
            </div>
          </Show>
        </section>
      </Show>

      {/* ------------------- Inventory: environment ---------------------- */}
      <Show when={data()}>
        <InventorySection
          open={envOpen()}
          onToggle={() => setEnvOpen(!envOpen())}
          title={t().shellAudit.tabEnv}
          meta={`${data()?.env_vars.length || 0} · ${summary()?.user_env_vars ?? 0} ${t().shellAudit.scopes.user}`}
        >
          <div class="space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <div class="relative flex-1 min-w-60">
                <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                <Input
                  type="text"
                  placeholder={t().shellAudit.searchEnv}
                  value={envQuery()}
                  onInput={(e) => {
                    setEnvQuery(e.currentTarget.value);
                    setEnvLimit(ENV_PAGE_SIZE);
                  }}
                  class="pl-8 w-full text-xs h-8"
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant={onlySecrets() ? 'destructive' : 'ghost'}
                class="h-8 text-xs"
                onClick={() => setOnlySecrets(!onlySecrets())}
              >
                <WarningIcon class="h-3.5 w-3.5" />
                {t().shellAudit.onlySecrets}
              </Button>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <For each={['ALL', 'user', 'runtime', 'system', 'other']}>
                {(scope) => (
                  <Button
                    type="button"
                    size="sm"
                    variant={envScope() === scope ? 'default' : 'ghost'}
                    class="h-7 text-[11px]"
                    onClick={() => {
                      setEnvScope(scope);
                      setEnvLimit(ENV_PAGE_SIZE);
                    }}
                  >
                    {scope === 'ALL' ? t().shellAudit.allScopes : scopeLabel(scope)}
                  </Button>
                )}
              </For>
              <div class="h-4 w-px bg-border-subtle mx-1" />
              <For each={envCategories()}>
                {(category) => (
                  <Button
                    type="button"
                    size="sm"
                    variant={envCategory() === category ? 'default' : 'ghost'}
                    class="h-7 text-[11px]"
                    onClick={() => {
                      setEnvCategory(category);
                      setEnvLimit(ENV_PAGE_SIZE);
                    }}
                  >
                    {category === 'ALL'
                      ? t().shellAudit.allCategories
                      : envCategoryLabel(category)}
                  </Button>
                )}
              </For>
            </div>

            <div class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.showing
                .replace('{shown}', String(Math.min(filteredEnv().length, envLimit())))
                .replace('{total}', String(filteredEnv().length))}
            </div>

            <div class="flex flex-col gap-1.5">
              <For each={filteredEnv().slice(0, envLimit())}>
                {(item) => (
                  <div class="glass-card-subtle px-3 py-2.5 transition-colors hover:border-border-hover">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono text-xs font-bold text-text-primary break-all">
                        {item.name}
                      </span>
                      <Badge variant={scopeVariant(item.scope)} size="sm">
                        {scopeLabel(item.scope)}
                      </Badge>
                      <Show when={item.is_secret}>
                        <Badge variant="destructive" size="sm">
                          {t().shellAudit.secret}
                        </Badge>
                      </Show>
                      <Show when={envCategoryLabel(item.category) !== scopeLabel(item.scope)}>
                        <Badge variant="secondary" size="sm">
                          {envCategoryLabel(item.category)}
                        </Badge>
                      </Show>
                      <span class="ml-auto font-mono text-[11px] text-text-muted shrink-0">
                        {item.source}
                      </span>
                      <button
                        type="button"
                        class="text-text-muted hover:text-accent transition-colors shrink-0"
                        aria-label={t().shellAudit.copyName}
                        onClick={() => copyToClipboard(item.name, item.name)}
                      >
                        <CopyIcon class="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div class="mt-1.5 flex flex-wrap items-center gap-2">
                      <code class="font-mono text-xs text-text-primary bg-bg-base/70 border border-border-subtle rounded px-1.5 py-0.5 break-all">
                        {item.display_value}
                      </code>
                      <Show when={item.is_secret}>
                        <span class="text-[11px] font-mono text-text-muted">
                          {t().shellAudit.maskedValueHint}
                        </span>
                      </Show>
                      <span class="text-[11px] text-text-muted font-mono">
                        {t().shellAudit.valueLength.replace('{len}', String(item.raw_length))}
                      </span>
                    </div>
                    <div class="mt-1 text-xs text-text-secondary">{lt(item.description)}</div>
                  </div>
                )}
              </For>
            </div>

            <Show when={filteredEnv().length > envLimit()}>
              <Button
                type="button"
                variant="ghost"
                class="w-full h-8 text-xs"
                onClick={() => setEnvLimit(envLimit() + ENV_PAGE_SIZE)}
              >
                {t().shellAudit.loadMore.replace(
                  '{count}',
                  String(filteredEnv().length - envLimit()),
                )}
              </Button>
            </Show>

            <Show when={data() && filteredEnv().length === 0}>
              <div class="py-8 text-center text-xs text-text-muted font-mono">
                {t().shellAudit.empty}
              </div>
            </Show>
          </div>
        </InventorySection>
      </Show>

      {/* --------------------- Inventory: commands ----------------------- */}
      <Show when={data()}>
        <InventorySection
          open={cmdOpen()}
          onToggle={() => setCmdOpen(!cmdOpen())}
          title={t().shellAudit.tabCommands}
          meta={`${data()?.commands.length || 0} · ${t().shellAudit.coverageShort.replace('{percent}', String(summary()?.coverage_percent ?? 0))}`}
        >
          <div class="space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <div class="relative flex-1 min-w-60">
                <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                <Input
                  type="text"
                  placeholder={t().shellAudit.searchCommands}
                  value={cmdQuery()}
                  onInput={(e) => {
                    setCmdQuery(e.currentTarget.value);
                    setCmdLimit(CMD_PAGE_SIZE);
                  }}
                  class="pl-8 w-full text-xs h-8"
                />
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <For each={cmdCategories()}>
                {(category) => (
                  <Button
                    type="button"
                    size="sm"
                    variant={cmdCategory() === category ? 'default' : 'ghost'}
                    class="h-7 text-[11px]"
                    onClick={() => {
                      setCmdCategory(category);
                      setCmdLimit(CMD_PAGE_SIZE);
                    }}
                  >
                    {category === 'ALL'
                      ? t().shellAudit.allCategories
                      : categoryLabel(category)}
                  </Button>
                )}
              </For>
            </div>

            <div class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.showing
                .replace(
                  '{shown}',
                  String(Math.min(filteredCommands().length, cmdLimit())),
                )
                .replace('{total}', String(filteredCommands().length))}
            </div>

            <div class="flex flex-col gap-1.5">
              <For each={filteredCommands().slice(0, cmdLimit())}>
                {(item) => {
                  const expanded = () => Boolean(revealed()[`cmd:${item.name}`]);
                  return (
                    <div class="glass-card-subtle px-3 py-2.5 transition-colors hover:border-border-hover">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-mono text-xs font-bold text-text-primary break-all">
                          {item.name}
                        </span>
                        <Show when={item.is_builtin}>
                          <Badge variant="info" size="sm">
                            {t().shellAudit.builtin}
                          </Badge>
                        </Show>
                        <Badge variant="secondary" size="sm">
                          {categoryLabel(item.category)}
                        </Badge>
                        <Show when={item.shadow_count > 1}>
                          <Badge variant="warning" size="sm">
                            ×{item.shadow_count}
                          </Badge>
                        </Show>
                        <span class="ml-auto font-mono text-[11px] text-text-muted shrink-0">
                          {item.origin_detail || item.source_kind}
                        </span>
                      </div>
                      <div class="mt-1 text-xs text-text-secondary">
                        {lt(item.description) || t().shellAudit.noDescription}
                      </div>
                      <div class="mt-1 flex items-start gap-2">
                        <TerminalIcon class="h-3.5 w-3.5 mt-0.5 text-text-muted shrink-0" />
                        <code class="font-mono text-[11px] text-text-muted break-all">
                          {item.effective_path}
                        </code>
                        <Show when={item.shadow_count > 1}>
                          <button
                            type="button"
                            class="ml-auto flex items-center gap-1 text-[11px] font-mono text-accent hover:underline shrink-0"
                            onClick={() => toggleReveal(`cmd:${item.name}`)}
                          >
                            {t().shellAudit.allPaths.replace(
                              '{count}',
                              String(item.shadow_count),
                            )}
                            <ChevronDownIcon
                              class="h-3 w-3 transition-transform"
                              classList={{ 'rotate-180': expanded() }}
                            />
                          </button>
                        </Show>
                      </div>
                      <Show when={expanded() && item.all_paths.length > 1}>
                        <ul class="mt-1.5 ml-5 space-y-0.5">
                          <For each={item.all_paths}>
                            {(path, index) => (
                              <li class="font-mono text-[11px] text-text-muted break-all leading-relaxed">
                                <span class="text-accent mr-1.5">{index() + 1}.</span>
                                {path}
                                <Show when={index() === 0}>
                                  <span class="ml-1.5 text-status-success">
                                    {t().shellAudit.effective}
                                  </span>
                                </Show>
                              </li>
                            )}
                          </For>
                        </ul>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>

            <Show when={filteredCommands().length > cmdLimit()}>
              <Button
                type="button"
                variant="ghost"
                class="w-full h-8 text-xs"
                onClick={() => setCmdLimit(cmdLimit() + CMD_PAGE_SIZE)}
              >
                {t().shellAudit.loadMore.replace(
                  '{count}',
                  String(filteredCommands().length - cmdLimit()),
                )}
              </Button>
            </Show>

            <Show when={data() && filteredCommands().length === 0}>
              <div class="py-8 text-center text-xs text-text-muted font-mono">
                {t().shellAudit.empty}
              </div>
            </Show>
          </div>
        </InventorySection>
      </Show>

      {/* ---------------------------- Loading ---------------------------- */}
      <Show when={isLoadingShellInventory() && !data()}>
        <div class="glass-card p-10 text-center text-sm text-text-muted">
          {t().shellAudit.scanning}
        </div>
      </Show>
    </div>
  );
};

// One inline metric: value + label, separated by hairlines instead of cards.
const Metric: Component<{ value: number | string; label: string; tone?: 'warning' }> = (
  props,
) => (
  <div class="flex items-baseline gap-1.5 pl-5 first:pl-0">
    <span
      class="text-lg font-bold tabular-nums"
      classList={{
        'text-text-primary': !props.tone,
        'text-status-warning': props.tone === 'warning',
      }}
    >
      {props.value}
    </span>
    <span class="text-[11px] text-text-muted">{props.label}</span>
  </div>
);
