import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import type { Component } from 'solid-js';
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
import { Badge, Button, Input, Tabs, TabsContent, TabsList, TabsTrigger } from './ui';
import { locale, t } from '../i18n';
import type {
  LocalizedText,
  ShellCommandRecord,
  ShellEnvVarRecord,
  ShellFinding,
  ShellPathDir,
} from '../types';

type AuditTab = 'env' | 'commands' | 'path' | 'findings';

const ENV_PAGE_SIZE = 120;
const CMD_PAGE_SIZE = 200;
const PATH_PAGE_SIZE = 80;

export const ShellAuditView: Component = () => {
  const [activeTab, setActiveTab] = createSignal<AuditTab>('env');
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
  const [envLimit, setEnvLimit] = createSignal(ENV_PAGE_SIZE);
  const [cmdLimit, setCmdLimit] = createSignal(CMD_PAGE_SIZE);
  const [pathLimit, setPathLimit] = createSignal(PATH_PAGE_SIZE);

  onMount(() => {
    fetchShellInventoryApi();
  });

  const data = () => shellInventory();
  const summary = () => data()?.summary;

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

  const pathFilters = createMemo(() => [
    { id: 'ALL', label: t().shellAudit.allCategories },
    { id: 'UNIQUE', label: t().shellAudit.pathUnique },
    { id: 'DUPLICATE', label: t().shellAudit.pathDuplicate },
    { id: 'MISSING', label: t().shellAudit.pathMissing },
  ]);

  const filteredPaths = createMemo(() => {
    const list = data()?.path_dirs || [];
    return list.filter((item: ShellPathDir) => {
      if (pathFilter() === 'DUPLICATE' && !item.duplicate_of) return false;
      if (pathFilter() === 'MISSING' && item.exists) return false;
      if (pathFilter() === 'UNIQUE' && item.duplicate_of) return false;
      return matches([item.path, item.origin], pathQuery());
    });
  });

  const filteredFindings = createMemo(() => {
    const list = data()?.findings || [];
    return list.filter((item: ShellFinding) => {
      if (findingSeverity() !== 'ALL' && item.severity !== findingSeverity()) return false;
      return matches(
        [lt(item.title), lt(item.detail), lt(item.suggestion), ...item.items],
        findingQuery(),
      );
    });
  });

  const toggleReveal = (name: string) =>
    setRevealed((prev) => ({ ...prev, [name]: !prev[name] }));

  const severityVariant = (severity: string) =>
    severity === 'critical' ? 'destructive' : severity === 'warning' ? 'warning' : 'info';

  const scopeVariant = (scope: string) =>
    scope === 'user' ? 'success' : scope === 'runtime' ? 'info' : 'secondary';

  return (
    <div class="flex flex-col gap-5" aria-label={t().shellAudit.title}>
      {/* Header */}
      <div class="hud-box flex flex-wrap items-center justify-between gap-3 p-4 shadow-lg bg-bg-surface/90">
        <div class="flex items-center gap-3">
          <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/15 text-accent text-lg border border-accent/20">
            <ShieldIcon class="h-4.5 w-4.5" />
          </span>
          <div>
            <h1 class="text-base font-bold text-text-primary m-0 tracking-tight">
              {t().shellAudit.title}
            </h1>
            <p class="text-xs text-text-muted m-0 mt-0.5">{t().shellAudit.subtitle}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Show when={data()?.path_source === 'login-shell'}>
            <Badge variant="info">{t().shellAudit.pathFromLoginShell}</Badge>
          </Show>
          <Show when={data()}>
            <span class="text-[11px] text-text-muted font-mono">
              {data()?.user}@{data()?.hostname} · {data()?.shell}
            </span>
          </Show>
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

      {/* Summary strip */}
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div class="glass-card-subtle p-3.5">
          <div class="text-[10px] uppercase tracking-wider text-text-muted font-mono">
            {t().shellAudit.statEnv}
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold text-text-primary tabular-nums">
              {summary()?.total_env_vars ?? '—'}
            </span>
            <span class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.statEnvBreakdown
                .replace('{user}', String(summary()?.user_env_vars ?? 0))
                .replace('{runtime}', String(summary()?.runtime_env_vars ?? 0))}
            </span>
          </div>
        </div>
        <div class="glass-card-subtle p-3.5">
          <div class="text-[10px] uppercase tracking-wider text-text-muted font-mono">
            {t().shellAudit.statCommands}
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold text-text-primary tabular-nums">
              {summary()?.total_commands ?? '—'}
            </span>
            <span class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.statCoverage
                .replace('{described}', String(summary()?.described_commands ?? 0))
                .replace('{percent}', String(summary()?.coverage_percent ?? 0))}
            </span>
          </div>
        </div>
        <div class="glass-card-subtle p-3.5">
          <div class="text-[10px] uppercase tracking-wider text-text-muted font-mono">
            {t().shellAudit.statShadowed}
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold text-text-primary tabular-nums">
              {summary()?.shadowed_commands ?? '—'}
            </span>
            <span class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.statShadowedHint}
            </span>
          </div>
        </div>
        <div class="glass-card-subtle p-3.5">
          <div class="text-[10px] uppercase tracking-wider text-text-muted font-mono">
            {t().shellAudit.statFindings}
          </div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-bold text-text-primary tabular-nums">
              {data()?.findings.length ?? '—'}
            </span>
            <span class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.statFindingsHint
                .replace('{critical}', String(summary()?.critical_findings ?? 0))
                .replace('{warning}', String(summary()?.warning_findings ?? 0))}
            </span>
          </div>
        </div>
      </div>

      <Tabs value={activeTab()} onValueChange={(d) => setActiveTab(d.value as AuditTab)} class="w-full">
        <TabsList class="mb-4">
          <TabsTrigger value="env">
            <span>{t().shellAudit.tabEnv}</span>
            <span class="rounded-full bg-bg-subtle px-1.5 py-0.2 text-[10px] mono tabular-nums">
              {data()?.env_vars.length || 0}
            </span>
          </TabsTrigger>
          <TabsTrigger value="commands">
            <span>{t().shellAudit.tabCommands}</span>
            <span class="rounded-full bg-bg-subtle px-1.5 py-0.2 text-[10px] mono tabular-nums">
              {data()?.commands.length || 0}
            </span>
          </TabsTrigger>
          <TabsTrigger value="path">
            <span>{t().shellAudit.tabPath}</span>
            <span class="rounded-full bg-bg-subtle px-1.5 py-0.2 text-[10px] mono tabular-nums">
              {data()?.path_dirs.length || 0}
            </span>
          </TabsTrigger>
          <TabsTrigger value="findings">
            <span>{t().shellAudit.tabFindings}</span>
            <span class="rounded-full bg-bg-subtle px-1.5 py-0.2 text-[10px] mono tabular-nums">
              {data()?.findings.length || 0}
            </span>
          </TabsTrigger>
        </TabsList>

        {/* ------------------------------- Environment ------------------------------ */}
        <TabsContent value="env">
          <section class="glass-card p-4 space-y-3">
            <div class="flex flex-col gap-3">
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
                      {category === 'ALL' ? t().shellAudit.allCategories : envCategoryLabel(category)}
                    </Button>
                  )}
                </For>
              </div>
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
                        <Show
                          when={envCategoryLabel(item.category) !== scopeLabel(item.scope)}
                        >
                          <Badge variant="secondary" size="sm">
                            {envCategoryLabel(item.category)}
                          </Badge>
                        </Show>
                        <span class="ml-auto font-mono text-[10px] text-text-muted">
                          {item.source}
                        </span>
                        <button
                          type="button"
                          class="text-text-muted hover:text-accent transition-colors"
                          aria-label={t().shellAudit.copyName}
                          onClick={() => copyToClipboard(item.name, item.name)}
                        >
                          <CopyIcon class="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div class="mt-1.5 flex flex-wrap items-center gap-2">
                        <code class="font-mono text-[11px] text-text-primary bg-bg-base/70 border border-border-subtle rounded px-1.5 py-0.5 break-all">
                          {item.display_value}
                        </code>
                        <Show when={item.is_secret}>
                          <span class="text-[10px] font-mono text-text-muted">
                            {t().shellAudit.maskedValueHint}
                          </span>
                        </Show>
                        <span class="text-[10px] text-text-muted font-mono">
                          {t().shellAudit.valueLength.replace('{len}', String(item.raw_length))}
                        </span>
                      </div>
                      <div class="mt-1 text-[11.5px] text-text-muted">{lt(item.description)}</div>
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
              <div class="py-10 text-center text-xs text-text-muted font-mono">
                {t().shellAudit.empty}
              </div>
            </Show>
          </section>
        </TabsContent>

        {/* -------------------------------- Commands -------------------------------- */}
        <TabsContent value="commands">
          <section class="glass-card p-4 space-y-3">
            <div class="flex flex-col gap-3">
              <div class="relative">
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
            </div>

            <div class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.showing
                .replace('{shown}', String(Math.min(filteredCommands().length, cmdLimit())))
                .replace('{total}', String(filteredCommands().length))}
              {' · '}
              {t().shellAudit.coverageShort.replace(
                '{percent}',
                String(summary()?.coverage_percent ?? 0),
              )}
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
                        <span class="ml-auto font-mono text-[10px] text-text-muted">
                          {item.origin_detail || item.source_kind}
                        </span>
                      </div>
                      <div class="mt-1 text-[11.5px] text-text-muted">
                        {lt(item.description) || t().shellAudit.noDescription}
                      </div>
                      <div class="mt-1 flex items-start gap-2">
                        <TerminalIcon class="h-3 w-3 mt-0.5 text-text-muted shrink-0" />
                        <code class="font-mono text-[10.5px] text-text-muted break-all">
                          {item.effective_path}
                        </code>
                        <Show when={item.shadow_count > 1}>
                          <button
                            type="button"
                            class="ml-auto flex items-center gap-1 text-[10px] font-mono text-accent hover:underline shrink-0"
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
                              <li class="font-mono text-[10.5px] text-text-muted break-all">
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
              <div class="py-10 text-center text-xs text-text-muted font-mono">
                {t().shellAudit.empty}
              </div>
            </Show>
          </section>
        </TabsContent>

        {/* ---------------------------------- PATH --------------------------------- */}
        <TabsContent value="path">
          <section class="glass-card p-4 space-y-3">
            <div class="flex flex-col gap-3">
              <div class="relative">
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
              </div>
            </div>

            <div class="text-[11px] text-text-muted font-mono">
              {t().shellAudit.pathSummary
                .replace('{total}', String(summary()?.path_dirs ?? 0))
                .replace('{unique}', String(summary()?.unique_path_dirs ?? 0))
                .replace('{duplicate}', String(summary()?.duplicate_path_dirs ?? 0))
                .replace('{missing}', String(summary()?.dead_path_dirs ?? 0))}
            </div>

            <div class="flex flex-col gap-1.5">
              <For each={filteredPaths().slice(0, pathLimit())}>
                {(item) => (
                  <div class="glass-card-subtle flex flex-wrap items-center gap-2 px-3 py-2">
                    <span class="font-mono text-[10px] text-text-muted w-8 tabular-nums">
                      #{item.index}
                    </span>
                    <code class="font-mono text-[11px] text-text-primary break-all flex-1">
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
                    <span class="font-mono text-[10px] text-text-muted tabular-nums">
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
          </section>
        </TabsContent>

        {/* -------------------------------- Findings -------------------------------- */}
        <TabsContent value="findings">
          <section class="glass-card p-4 space-y-3">
            <div class="flex flex-col gap-3">
              <div class="relative">
                <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
                <Input
                  type="text"
                  placeholder={t().shellAudit.searchFindings}
                  value={findingQuery()}
                  onInput={(e) => setFindingQuery(e.currentTarget.value)}
                  class="pl-8 w-full text-xs h-8"
                />
              </div>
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
                      {severity === 'ALL' ? t().shellAudit.allSeverities : severityLabel(severity)}
                    </Button>
                  )}
                </For>
              </div>
            </div>

            <div class="flex flex-col gap-2.5">
              <For each={filteredFindings()}>
                {(item) => (
                  <div class="glass-card-subtle p-3.5">
                    <div class="flex flex-wrap items-center gap-2">
                      <Badge variant={severityVariant(item.severity)} size="sm">
                        {severityLabel(item.severity)}
                      </Badge>
                      <span class="text-xs font-bold text-text-primary">{lt(item.title)}</span>
                      <Show when={item.code}>
                        <span class="ml-auto font-mono text-[10px] text-text-muted">
                          {item.code}
                        </span>
                      </Show>
                    </div>
                    <p class="mt-1.5 mb-0 text-[11.5px] text-text-muted leading-relaxed">
                      {lt(item.detail)}
                    </p>
                    <Show when={item.items.length > 0}>
                      <ul class="mt-2 mb-0 pl-4 space-y-0.5">
                        <For each={item.items}>
                          {(entry) => (
                            <li class="font-mono text-[10.5px] text-text-muted break-all">
                              {entry}
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <div class="mt-2 rounded-r-md border-l-2 border-accent bg-accent/8 px-2.5 py-1.5">
                      <span class="text-[10px] font-bold uppercase tracking-wide text-accent mr-1.5">
                        {t().shellAudit.suggestion}
                      </span>
                      <span class="text-[11.5px] text-text-primary">{lt(item.suggestion)}</span>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <Show when={data() && filteredFindings().length === 0}>
              <div class="flex flex-col items-center gap-2 py-10 text-text-muted">
                <SuccessIcon class="h-6 w-6 text-status-success" />
                <span class="text-xs font-mono">{t().shellAudit.noFindings}</span>
              </div>
            </Show>
          </section>
        </TabsContent>
      </Tabs>

      <Show when={isLoadingShellInventory() && !data()}>
        <div class="glass-card p-10 text-center text-xs text-text-muted font-mono">
          {t().shellAudit.scanning}
        </div>
      </Show>
    </div>
  );
};
