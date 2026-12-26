import {
  ALL_ACCOUNTS_TAB,
  isSameModelFilter,
  resolveAutoFollowTab,
  type AccountModelActivitySnapshot,
  type AccountTabSummary,
  type ModelActivityRow,
  type ModelActivityStatus,
  type ModelFilterKey,
} from "@t3tools/client-runtime/state/account-model-activity";
import { Plural, T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  LayersIcon,
  LockIcon,
  LockOpenIcon,
  XIcon,
} from "lucide-react";
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const COLLAPSE_STORAGE_KEY = "t3code:subagent-account-matrix-collapsed";

function readInitialCollapsed(): boolean {
  try {
    return (
      typeof window !== "undefined" && window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(COLLAPSE_STORAGE_KEY, collapsed ? "1" : "0");
    }
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}

function statusDotClass(status: ModelActivityStatus): string {
  switch (status) {
    case "running":
      return "bg-info";
    case "waiting":
      return "bg-warning";
    case "pending":
      return "bg-muted-foreground/70";
    case "failed":
      return "bg-destructive";
    case "completed":
      return "bg-success/80";
    default:
      return "bg-muted-foreground/30";
  }
}

function rowToneClass(status: ModelActivityStatus, selected: boolean): string {
  if (selected) {
    return "border-primary/60 bg-primary/10 text-foreground";
  }
  switch (status) {
    case "running":
      return "border-info/45 bg-info/10 text-foreground hover:bg-info/15";
    case "waiting":
      return "border-warning/45 bg-warning/10 text-foreground hover:bg-warning/15";
    case "pending":
      return "border-border bg-accent/55 text-foreground hover:bg-accent/80";
    case "failed":
      return "border-destructive/40 bg-destructive/8 text-foreground hover:bg-destructive/12";
    case "completed":
      return "border-border/60 bg-background/60 text-foreground/85 hover:bg-accent/50";
    default:
      return [
        "border-transparent bg-transparent text-muted-foreground",
        "hover:border-border/50 hover:bg-accent/40 hover:text-foreground",
      ].join(" ");
  }
}

function StatusGlyph({ status }: { readonly status: ModelActivityStatus }) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex shrink-0 text-info">
          <Spinner size="xs" />
        </span>
      );
    case "waiting":
      return <ClockIcon aria-hidden className="size-3 shrink-0 text-warning" />;
    case "pending":
      return (
        <span className="inline-flex shrink-0">
          <Spinner size="xs" tone="muted" />
        </span>
      );
    case "failed":
      return <CircleAlertIcon aria-hidden className="size-3 shrink-0 text-destructive" />;
    case "completed":
      return <CheckIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
    default:
      return (
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(status))}
        />
      );
  }
}

function modelRowCountLabel(row: ModelActivityRow): string | null {
  const activeCount = row.runningCount + row.waitingCount + row.pendingCount;
  if (activeCount > 1) return `${activeCount}`;
  if (row.failedCount > 0 && activeCount === 0) return `${row.failedCount}`;
  if (row.completedCount > 1 && activeCount === 0) return `${row.completedCount}`;
  return null;
}

function ModelRowTooltipContent({ row }: { readonly row: ModelActivityRow }) {
  const gt = useGT();
  const statusText =
    row.status === "running"
      ? gt`Running`
      : row.status === "waiting"
        ? gt`Waiting`
        : row.status === "pending"
          ? gt`Pending`
          : row.status === "failed"
            ? gt`Failed`
            : row.status === "completed"
              ? gt`Completed`
              : gt`Idle`;
  return (
    <TooltipPopup side="inline-start">
      <div className="flex max-w-64 flex-col gap-1 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span dir="ltr" className="truncate font-mono font-medium">
            {row.model}
          </span>
          <span className="shrink-0 text-muted-foreground">{statusText}</span>
        </div>
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground",
          )}
        >
          <bdi>{row.accountLabel}</bdi>
          <span aria-hidden>·</span>
          <span dir="ltr" className="font-mono">
            {row.instanceId}
          </span>
          {row.driver ? (
            <>
              <span aria-hidden>·</span>
              <span dir="ltr">{row.driver}</span>
            </>
          ) : null}
        </div>
        {row.requestedModels.length > 0 ? (
          <div className="text-2xs text-muted-foreground">
            <T>
              Requested:{" "}
              <span dir="ltr" className="font-mono">
                <Var>{row.requestedModels.join(", ")}</Var>
              </span>
            </T>
          </div>
        ) : null}
        {!row.inCatalog ? (
          <div className="text-2xs text-muted-foreground">
            <T>Not in static catalog</T>
          </div>
        ) : null}
        {row.hasParentActivity ? (
          <div className="text-2xs text-info">
            <T>Used by current thread</T>
          </div>
        ) : null}
        <div
          className={cn(
            "flex flex-wrap gap-x-2 gap-y-0.5 text-2xs tabular-nums text-muted-foreground",
          )}
        >
          {row.runningCount > 0 ? (
            <span>
              <T>
                <Plural
                  n={row.runningCount}
                  one={
                    <>
                      <Var>{row.runningCount}</Var> running
                    </>
                  }
                >
                  <Var>{row.runningCount}</Var> running
                </Plural>
              </T>
            </span>
          ) : null}
          {row.waitingCount > 0 ? (
            <span>
              <T>
                <Plural
                  n={row.waitingCount}
                  one={
                    <>
                      <Var>{row.waitingCount}</Var> waiting
                    </>
                  }
                >
                  <Var>{row.waitingCount}</Var> waiting
                </Plural>
              </T>
            </span>
          ) : null}
          {row.pendingCount > 0 ? (
            <span>
              <T>
                <Plural
                  n={row.pendingCount}
                  one={
                    <>
                      <Var>{row.pendingCount}</Var> pending
                    </>
                  }
                >
                  <Var>{row.pendingCount}</Var> pending
                </Plural>
              </T>
            </span>
          ) : null}
          {row.failedCount > 0 ? (
            <span className="text-destructive">
              <T>
                <Plural
                  n={row.failedCount}
                  one={
                    <>
                      <Var>{row.failedCount}</Var> failed
                    </>
                  }
                >
                  <Var>{row.failedCount}</Var> failed
                </Plural>
              </T>
            </span>
          ) : null}
          {row.completedCount > 0 ? (
            <span>
              <T>
                <Plural
                  n={row.completedCount}
                  one={
                    <>
                      <Var>{row.completedCount}</Var> done
                    </>
                  }
                >
                  <Var>{row.completedCount}</Var> done
                </Plural>
              </T>
            </span>
          ) : null}
        </div>
      </div>
    </TooltipPopup>
  );
}

function ModelActivityItem(props: {
  readonly row: ModelActivityRow;
  readonly showAccountBadge: boolean;
  readonly selected: boolean;
  readonly onToggleFilter: (filter: ModelFilterKey) => void;
}) {
  const { row, showAccountBadge, selected, onToggleFilter } = props;
  const countLabel = modelRowCountLabel(row);
  const accentStyle =
    row.status === "running" && row.accentColor && !selected
      ? ({ borderColor: row.accentColor } as CSSProperties)
      : undefined;

  return (
    <Tooltip>
      <TooltipTrigger
        delay={250}
        render={
          <button
            type="button"
            data-testid={`account-matrix-model-${row.accountKey}-${row.model}`}
            aria-pressed={selected}
            onClick={() =>
              onToggleFilter({
                environmentId: row.environmentId,
                instanceId: row.instanceId,
                model: row.model,
              })
            }
            style={accentStyle}
            className={cn(
              "flex w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1",
              "text-start transition-colors outline-none",
              "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
              rowToneClass(row.status, selected),
            )}
          />
        }
      >
        <StatusGlyph status={row.status} />
        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-2xs font-medium">
          {row.displayName}
        </span>
        {showAccountBadge && row.driver ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
            <ProviderInstanceIcon
              driverKind={row.driver}
              displayName={row.accountLabel}
              accentColor={row.accentColor ?? undefined}
              size="compact"
            />
          </span>
        ) : showAccountBadge ? (
          <span className="max-w-14 shrink-0 truncate text-2xs text-muted-foreground">
            <bdi>{row.accountLabel}</bdi>
          </span>
        ) : null}
        {row.hasParentActivity ? (
          <span
            className={cn(
              "shrink-0 rounded-xs bg-muted px-1 py-px text-3xs",
              "leading-tight text-muted-foreground",
            )}
          >
            <T context="badge indicating the current parent thread uses this model">main</T>
          </span>
        ) : null}
        {!row.inCatalog ? (
          <span
            className={cn(
              "shrink-0 rounded-xs border border-border/70 px-1 py-px text-3xs",
              "leading-tight text-muted-foreground",
            )}
          >
            <T context="badge for a model observed at runtime outside the static catalog">live</T>
          </span>
        ) : null}
        {countLabel ? (
          <span className="shrink-0 text-2xs font-medium tabular-nums text-muted-foreground">
            {countLabel}
          </span>
        ) : null}
      </TooltipTrigger>
      <ModelRowTooltipContent row={row} />
    </Tooltip>
  );
}

function AccountTabButton(props: {
  readonly tabId: string;
  readonly panelId: string;
  readonly active: boolean;
  readonly account: AccountTabSummary;
  readonly onClick: () => void;
}) {
  const { tabId, panelId, active, account, onClick } = props;
  const dotStyle =
    account.activeCount > 0 && account.accentColor
      ? ({ backgroundColor: account.accentColor } as CSSProperties)
      : undefined;

  return (
    <button
      id={tabId}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      data-testid={`account-matrix-tab-${account.accountKey}`}
      onClick={onClick}
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border",
        "px-2 py-1 text-2xs transition-colors outline-none",
        "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        active
          ? "border-border bg-background font-medium text-foreground"
          : [
              "border-transparent bg-transparent text-muted-foreground",
              "hover:bg-accent/50 hover:text-foreground",
            ],
      )}
    >
      {account.driver ? (
        <ProviderInstanceIcon
          driverKind={account.driver}
          displayName={account.displayName}
          accentColor={account.accentColor ?? undefined}
          size="compact"
        />
      ) : null}
      <span dir="auto" className="max-w-24 truncate">
        <bdi>{account.displayName}</bdi>
      </span>
      {account.remote && account.remoteLabel ? (
        <span className="text-3xs text-muted-foreground/80">
          <bdi>{account.remoteLabel}</bdi>
        </span>
      ) : null}
      {account.activeCount > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
          <span
            aria-hidden
            style={dotStyle}
            className={cn(
              "size-1.5 rounded-full",
              account.runningCount > 0 ? "bg-info" : "bg-warning",
            )}
          />
          <span className="text-3xs font-medium text-foreground">{account.activeCount}</span>
        </span>
      ) : account.failedCount > 0 ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
      ) : null}
    </button>
  );
}

export function SubagentAccountMatrix(props: {
  readonly snapshot: AccountModelActivitySnapshot;
  readonly selectedFilter: ModelFilterKey | null;
  readonly onToggleFilter: (filter: ModelFilterKey) => void;
  readonly onClearFilter: () => void;
}) {
  const gt = useGT();
  const baseId = useId();
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const { snapshot, selectedFilter, onToggleFilter, onClearFilter } = props;

  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const [autoFollow, setAutoFollow] = useState<boolean>(true);
  const [manualOverride, setManualOverride] = useState<boolean>(false);
  const [tabState, setTabState] = useState<{
    readonly activeTab: string;
    readonly lastLatestActiveAccountKey: string | null;
  }>({
    activeTab: ALL_ACCOUNTS_TAB,
    lastLatestActiveAccountKey: null,
  });

  const nextActiveTab = resolveAutoFollowTab({
    activeTab: tabState.activeTab,
    autoFollow,
    manualOverride,
    snapshot,
    prevLatestActiveAccountKey: tabState.lastLatestActiveAccountKey,
  });
  if (
    nextActiveTab !== tabState.activeTab ||
    snapshot.latestActiveAccountKey !== tabState.lastLatestActiveAccountKey
  ) {
    setTabState({
      activeTab: nextActiveTab,
      lastLatestActiveAccountKey: snapshot.latestActiveAccountKey,
    });
  }

  if (snapshot.accounts.length === 0) return null;

  const activeAccount =
    nextActiveTab === ALL_ACCOUNTS_TAB
      ? null
      : (snapshot.accounts.find((account) => account.accountKey === nextActiveTab) ?? null);
  const visibleRows = activeAccount ? activeAccount.models : snapshot.allRows;
  const tabKeys = [ALL_ACCOUNTS_TAB, ...snapshot.accounts.map((account) => account.accountKey)];
  const panelId = `${baseId}-panel`;
  const tabDomId = (tabKey: string) => `${baseId}-tab-${tabKey}`;
  const activeTabDomId = tabDomId(activeAccount?.accountKey ?? ALL_ACCOUNTS_TAB);

  const selectTab = (tabKey: string) => {
    setManualOverride(true);
    setTabState({
      activeTab: tabKey,
      lastLatestActiveAccountKey: snapshot.latestActiveAccountKey,
    });
  };

  const handleTablistKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    event.preventDefault();
    const currentKey = activeAccount?.accountKey ?? ALL_ACCOUNTS_TAB;
    const currentIndex = Math.max(0, tabKeys.indexOf(currentKey));
    const isRtl =
      typeof window !== "undefined" &&
      window.getComputedStyle(event.currentTarget).direction === "rtl";
    let nextIndex = currentIndex;
    if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabKeys.length - 1;
    } else {
      const step = event.key === "ArrowRight" ? (isRtl ? -1 : 1) : isRtl ? 1 : -1;
      nextIndex = (currentIndex + step + tabKeys.length) % tabKeys.length;
    }
    const targetKey = tabKeys[nextIndex]!;
    selectTab(targetKey);
    const tabButtons = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabButtons?.[nextIndex]?.focus();
  };

  const toggleAutoFollow = () => {
    if (autoFollow && manualOverride) {
      setManualOverride(false);
      if (snapshot.latestActiveAccountKey) {
        setTabState({
          activeTab: snapshot.latestActiveAccountKey,
          lastLatestActiveAccountKey: snapshot.latestActiveAccountKey,
        });
      }
      return;
    }
    const next = !autoFollow;
    setAutoFollow(next);
    if (next) {
      setManualOverride(false);
      if (snapshot.latestActiveAccountKey) {
        setTabState({
          activeTab: snapshot.latestActiveAccountKey,
          lastLatestActiveAccountKey: snapshot.latestActiveAccountKey,
        });
      }
    }
  };

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    writeCollapsed(next);
  };

  return (
    <section
      data-testid="subagent-account-matrix"
      aria-label={gt`Accounts and models`}
      className="shrink-0 border-b border-border/60 bg-muted/20"
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-start text-2xs",
            "font-medium text-foreground outline-none",
            "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          )}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
          <span className="truncate">
            <T>Accounts & Models</T>
          </span>
          {snapshot.totalActiveCount > 0 ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full bg-info/15",
                "px-1.5 py-px text-3xs font-medium tabular-nums text-info",
              )}
            >
              {snapshot.hasRunning ? <Spinner size="xs" /> : null}
              {snapshot.totalActiveCount}
            </span>
          ) : null}
        </button>

        {selectedFilter ? (
          <Button
            variant="outline"
            size="micro"
            onClick={onClearFilter}
            aria-label={gt`Clear model filter`}
          >
            <span dir="ltr" className="max-w-20 truncate font-mono">
              {selectedFilter.model}
            </span>
            <XIcon aria-hidden className="size-2.5" />
          </Button>
        ) : null}

        <Tooltip>
          <TooltipTrigger
            delay={250}
            render={
              <Button
                variant={autoFollow && !manualOverride ? "secondary" : "ghost-muted"}
                size="icon-micro"
                aria-pressed={autoFollow && !manualOverride}
                aria-label={
                  autoFollow && !manualOverride
                    ? gt`Auto-follow active account (on)`
                    : gt`Auto-follow active account (paused)`
                }
                onClick={toggleAutoFollow}
              />
            }
          >
            {autoFollow && !manualOverride ? (
              <LockOpenIcon aria-hidden className="size-3" />
            ) : (
              <LockIcon aria-hidden className="size-3" />
            )}
          </TooltipTrigger>
          <TooltipPopup side="inline-start">
            {autoFollow && !manualOverride ? (
              <T>Auto-follow on (switches to active account)</T>
            ) : manualOverride ? (
              <T>Auto-follow paused by manual tab selection — click to resume</T>
            ) : (
              <T>Auto-follow off</T>
            )}
          </TooltipPopup>
        </Tooltip>
      </div>

      {!collapsed ? (
        <div className="flex flex-col gap-1.5 px-2 pb-2">
          <div
            ref={tablistRef}
            role="tablist"
            aria-label={gt`Accounts`}
            onKeyDown={handleTablistKeyDown}
            className={cn(
              "flex items-center gap-1 overflow-x-auto pb-0.5",
              "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            )}
          >
            <button
              id={tabDomId(ALL_ACCOUNTS_TAB)}
              type="button"
              role="tab"
              aria-selected={activeAccount === null}
              aria-controls={panelId}
              tabIndex={activeAccount === null ? 0 : -1}
              data-testid="account-matrix-tab-all"
              onClick={() => selectTab(ALL_ACCOUNTS_TAB)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1",
                "text-2xs transition-colors outline-none",
                "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                activeAccount === null
                  ? "border-border bg-background font-medium text-foreground"
                  : [
                      "border-transparent bg-transparent text-muted-foreground",
                      "hover:bg-accent/50 hover:text-foreground",
                    ],
              )}
            >
              <LayersIcon aria-hidden className="size-3 shrink-0" />
              <span>
                <T context="tab showing active and recent models across all accounts">All</T>
              </span>
              {snapshot.totalActiveCount > 0 ? (
                <span className="text-3xs font-medium tabular-nums text-info">
                  {snapshot.totalActiveCount}
                </span>
              ) : null}
            </button>

            {snapshot.accounts.map((account) => (
              <AccountTabButton
                key={account.accountKey}
                tabId={tabDomId(account.accountKey)}
                panelId={panelId}
                active={activeAccount?.accountKey === account.accountKey}
                account={account}
                onClick={() => selectTab(account.accountKey)}
              />
            ))}
          </div>

          <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={activeTabDomId}
            className="rounded-md border border-border/60 bg-background/50"
          >
            <ScrollArea className="max-h-40">
              {visibleRows.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-2xs text-muted-foreground">
                  {activeAccount === null ? (
                    <T>No active models yet — pick an account tab to browse all models.</T>
                  ) : (
                    <T>No models reported for this account.</T>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1 p-1">
                  {visibleRows.map((row) => {
                    const rowFilter: ModelFilterKey = {
                      environmentId: row.environmentId,
                      instanceId: row.instanceId,
                      model: row.model,
                    };
                    return (
                      <ModelActivityItem
                        key={`${row.accountKey}:${row.model}`}
                        row={row}
                        showAccountBadge={activeAccount === null}
                        selected={isSameModelFilter(selectedFilter, rowFilter)}
                        onToggleFilter={onToggleFilter}
                      />
                    );
                  })}
                  {activeAccount === null && snapshot.hiddenAllRowCount > 0 ? (
                    <div className="px-2 py-1 text-center text-3xs text-muted-foreground">
                      <T>
                        <Plural
                          n={snapshot.hiddenAllRowCount}
                          one={
                            <>
                              +<Var>{snapshot.hiddenAllRowCount}</Var> more model
                            </>
                          }
                        >
                          +<Var>{snapshot.hiddenAllRowCount}</Var> more models
                        </Plural>
                      </T>
                    </div>
                  ) : null}
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      ) : null}
    </section>
  );
}
