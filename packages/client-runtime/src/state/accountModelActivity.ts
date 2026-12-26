import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveSelectableModel } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";

import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
} from "./providerInstanceDisplay.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

export const ALL_ACCOUNTS_TAB = "all" as const;

export type ModelActivityStatus =
  | "running"
  | "waiting"
  | "pending"
  | "failed"
  | "completed"
  | "idle";

export interface ModelFilterKey {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
}

export interface ModelActivityRow {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly accountKey: string;
  readonly accountLabel: string;
  readonly driver: ProviderDriverKind | null;
  readonly accentColor: string | null;
  readonly model: string;
  readonly displayName: string;
  readonly inCatalog: boolean;
  readonly status: ModelActivityStatus;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly pendingCount: number;
  readonly failedCount: number;
  readonly completedCount: number;
  readonly hasParentActivity: boolean;
  readonly requestedModels: ReadonlyArray<string>;
  readonly latestUpdatedAtMs: number;
}

export interface AccountTabSummary {
  readonly accountKey: string;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly driver: ProviderDriverKind | null;
  readonly accentColor: string | null;
  readonly enabled: boolean;
  readonly remote: boolean;
  readonly remoteLabel: string | null;
  readonly models: ReadonlyArray<ModelActivityRow>;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly pendingCount: number;
  readonly failedCount: number;
  readonly activeCount: number;
  readonly latestActiveAtMs: number;
}

export interface AccountModelActivitySnapshot {
  readonly accounts: ReadonlyArray<AccountTabSummary>;
  readonly allRows: ReadonlyArray<ModelActivityRow>;
  readonly hiddenAllRowCount: number;
  readonly totalActiveCount: number;
  readonly hasRunning: boolean;
  readonly latestActiveAccountKey: string | null;
  readonly latestActiveAtMs: number;
}

export const UNKNOWN_MODEL_ID = "unknown";
export const ALL_TAB_MAX_ROWS = 24;

const STATUS_PRIORITY: Readonly<Record<ModelActivityStatus, number>> = {
  running: 5,
  waiting: 4,
  pending: 3,
  failed: 2,
  completed: 1,
  idle: 0,
};

export function makeAccountKey(environmentId: string, instanceId: string): string {
  return `${environmentId}:${instanceId}`;
}

function normalizeModelId(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : UNKNOWN_MODEL_ID;
}

function isNonEmpty(raw: string | null | undefined): raw is string {
  return typeof raw === "string" && raw.trim().length > 0;
}

function toEpochMs(value: DateTime.Utc | string | null | undefined): number {
  if (!value) return 0;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return DateTime.toEpochMillis(value);
}

function normalizeActivityStatus(
  status: OrchestrationV2TurnItemStatus | ModelActivityStatus | string,
  parked?: boolean,
): ModelActivityStatus {
  if (status === "idle" && parked === true) return "waiting";
  switch (status) {
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "pending":
      return "pending";
    case "failed":
      return "failed";
    case "completed":
    case "cancelled":
    case "interrupted":
      return "completed";
    default:
      return "idle";
  }
}

function isLiveStatus(status: ModelActivityStatus): boolean {
  return status === "running" || status === "waiting" || status === "pending";
}

export function mapParentRunStatus(status: string | null | undefined): ModelActivityStatus {
  switch (status) {
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "preparing":
    case "starting":
    case "queued":
      return "pending";
    case "failed":
      return "failed";
    case "completed":
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "completed";
    default:
      return "idle";
  }
}

function higherPriorityStatus(
  a: ModelActivityStatus,
  b: ModelActivityStatus,
): ModelActivityStatus {
  return STATUS_PRIORITY[a] >= STATUS_PRIORITY[b] ? a : b;
}

function canonicalizeModelId(
  rawModel: string | null | undefined,
  provider: Pick<ServerProvider, "driver" | "models"> | undefined,
): string {
  const normalized = normalizeModelId(rawModel);
  if (!provider || normalized === UNKNOWN_MODEL_ID) return normalized;
  return resolveSelectableModel(provider.driver, normalized, provider.models) ?? normalized;
}

function activityTimestampMs(
  status: ModelActivityStatus,
  timing: {
    readonly startedAt: DateTime.Utc | string | null | undefined;
    readonly completedAt: DateTime.Utc | string | null | undefined;
    readonly updatedAt: DateTime.Utc | string | null | undefined;
  },
): number {
  if (isLiveStatus(status)) {
    return toEpochMs(timing.startedAt) || toEpochMs(timing.updatedAt);
  }
  return Math.max(
    toEpochMs(timing.updatedAt),
    toEpochMs(timing.completedAt),
    toEpochMs(timing.startedAt),
  );
}

interface ResolvedRowIdentity {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | null;
  readonly remoteLabel: string | null;
  readonly resolvedModel: string;
  readonly requestedModel: string | null;
}

function lookupProviderInMap(
  providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
  envId: EnvironmentId,
  instanceId: ProviderInstanceId,
): ServerProvider | undefined {
  return providersByEnvironment.get(envId)?.find((entry) => entry.instanceId === instanceId);
}

function resolveSubagentRowIdentity(
  row: ThreadSubagentOverviewRow,
  baseEnvironmentId: EnvironmentId,
  providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
): ResolvedRowIdentity | null {
  const { subagent, childShell } = row;
  const remoteChild = subagent?.remoteChild;
  const environmentId = remoteChild?.environmentId ?? baseEnvironmentId;
  const remoteLabel = remoteChild?.label ?? null;

  const metadataSelection =
    subagent?.modelSelection ??
    (isNonEmpty(subagent?.model) ? undefined : childShell?.modelSelection);

  const instanceId =
    metadataSelection?.instanceId ??
    subagent?.providerInstanceId ??
    childShell?.providerInstanceId ??
    null;

  if (!instanceId) return null;

  const provider = lookupProviderInMap(providersByEnvironment, environmentId, instanceId);

  const requestedRaw = isNonEmpty(subagent?.modelSelection?.model)
    ? subagent.modelSelection.model.trim()
    : isNonEmpty(subagent?.model)
      ? subagent.model.trim()
      : isNonEmpty(childShell?.modelSelection?.model)
        ? childShell.modelSelection.model.trim()
        : null;

  const executedRaw = isNonEmpty(subagent?.executedModel) ? subagent.executedModel.trim() : null;
  const resolvedModel = canonicalizeModelId(executedRaw ?? requestedRaw, provider);
  const requestedCanonical = requestedRaw ? canonicalizeModelId(requestedRaw, provider) : null;
  const requestedModel =
    requestedRaw !== null && requestedRaw !== resolvedModel && requestedCanonical !== resolvedModel
      ? requestedRaw
      : null;

  return {
    environmentId,
    instanceId,
    driver: subagent?.driver ?? null,
    remoteLabel,
    resolvedModel,
    requestedModel,
  };
}

interface MutableModelEntry {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly accountKey: string;
  model: string;
  displayName: string;
  inCatalog: boolean;
  status: ModelActivityStatus;
  runningCount: number;
  waitingCount: number;
  pendingCount: number;
  failedCount: number;
  completedCount: number;
  hasParentActivity: boolean;
  requestedModels: Set<string>;
  latestUpdatedAtMs: number;
}

interface MutableAccountEntry {
  readonly accountKey: string;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  displayName: string;
  driver: ProviderDriverKind | null;
  accentColor: string | null;
  enabled: boolean;
  remote: boolean;
  remoteLabel: string | null;
  models: Map<string, MutableModelEntry>;
  latestActiveAtMs: number;
}

function getOrCreateAccount(
  accounts: Map<string, MutableAccountEntry>,
  params: {
    readonly environmentId: EnvironmentId;
    readonly instanceId: ProviderInstanceId;
    readonly provider: ServerProvider | undefined;
    readonly driverFallback: ProviderDriverKind | null;
    readonly remote: boolean;
    readonly remoteLabel: string | null;
  },
): MutableAccountEntry {
  const key = makeAccountKey(params.environmentId, params.instanceId);
  const existing = accounts.get(key);
  if (existing) {
    if (!existing.driver && params.driverFallback) {
      existing.driver = params.driverFallback;
    }
    if (params.remote && !existing.remote) {
      existing.remote = true;
      existing.remoteLabel = params.remoteLabel;
    }
    return existing;
  }

  const provider = params.provider;
  const displayName = provider ? resolveProviderInstanceDisplayName(provider) : params.instanceId;
  const accentColor = normalizeProviderAccentColor(provider?.accentColor) ?? null;

  const entry: MutableAccountEntry = {
    accountKey: key,
    environmentId: params.environmentId,
    instanceId: params.instanceId,
    displayName,
    driver: provider?.driver ?? params.driverFallback,
    accentColor,
    enabled: provider?.enabled ?? true,
    remote: params.remote,
    remoteLabel: params.remoteLabel,
    models: new Map(),
    latestActiveAtMs: 0,
  };

  for (const model of provider?.models ?? []) {
    const modelId = normalizeModelId(model.slug);
    if (entry.models.has(modelId)) continue;
    entry.models.set(modelId, {
      environmentId: params.environmentId,
      instanceId: params.instanceId,
      accountKey: key,
      model: modelId,
      displayName: model.shortName?.trim() || model.name.trim() || modelId,
      inCatalog: true,
      status: "idle",
      runningCount: 0,
      waitingCount: 0,
      pendingCount: 0,
      failedCount: 0,
      completedCount: 0,
      hasParentActivity: false,
      requestedModels: new Set(),
      latestUpdatedAtMs: 0,
    });
  }

  accounts.set(key, entry);
  return entry;
}

function getOrCreateModel(
  account: MutableAccountEntry,
  rawModelId: string,
  provider: Pick<ServerProvider, "driver" | "models"> | undefined,
): MutableModelEntry {
  const canonical = canonicalizeModelId(rawModelId, provider);
  const existing = account.models.get(canonical);
  if (existing) return existing;

  const created: MutableModelEntry = {
    environmentId: account.environmentId,
    instanceId: account.instanceId,
    accountKey: account.accountKey,
    model: canonical,
    displayName: canonical === UNKNOWN_MODEL_ID ? "Unknown model" : canonical,
    inCatalog: false,
    status: "idle",
    runningCount: 0,
    waitingCount: 0,
    pendingCount: 0,
    failedCount: 0,
    completedCount: 0,
    hasParentActivity: false,
    requestedModels: new Set(),
    latestUpdatedAtMs: 0,
  };
  account.models.set(canonical, created);
  return created;
}

function recordActivity(
  account: MutableAccountEntry,
  model: MutableModelEntry,
  params: {
    readonly status: ModelActivityStatus;
    readonly updatedAtMs: number;
    readonly requestedModel?: string | null;
    readonly isParent?: boolean;
  },
): void {
  if (params.requestedModel && params.requestedModel !== model.model) {
    model.requestedModels.add(params.requestedModel);
  }
  if (params.isParent) {
    model.hasParentActivity = true;
  }
  model.status = higherPriorityStatus(model.status, params.status);
  if (params.updatedAtMs > model.latestUpdatedAtMs) {
    model.latestUpdatedAtMs = params.updatedAtMs;
  }

  if (params.status === "running") model.runningCount += 1;
  else if (params.status === "waiting") model.waitingCount += 1;
  else if (params.status === "pending") model.pendingCount += 1;
  else if (params.status === "failed") model.failedCount += 1;
  else if (params.status === "completed") model.completedCount += 1;

  if (isLiveStatus(params.status) && params.updatedAtMs >= account.latestActiveAtMs) {
    account.latestActiveAtMs = params.updatedAtMs;
  }
}

function compareModelRows(a: ModelActivityRow, b: ModelActivityRow): number {
  const priorityDiff = STATUS_PRIORITY[b.status] - STATUS_PRIORITY[a.status];
  if (priorityDiff !== 0) return priorityDiff;
  if (b.latestUpdatedAtMs !== a.latestUpdatedAtMs) {
    return b.latestUpdatedAtMs - a.latestUpdatedAtMs;
  }
  if (a.inCatalog !== b.inCatalog) return a.inCatalog ? -1 : 1;
  return a.displayName.localeCompare(b.displayName);
}

function collectWorkflowMembers(row: ThreadSubagentOverviewRow) {
  if (!row.workflowGroup) return [];
  return [
    ...row.workflowGroup.phases.flatMap((phase) => phase.members),
    ...row.workflowGroup.unphasedMembers,
  ];
}

export function deriveAccountModelActivity(input: {
  readonly environmentId: EnvironmentId;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly rows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly workflowMemberDescendants?: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly parentModelSelection?: ModelSelection | null;
  readonly parentStatus?: ModelActivityStatus | null;
  readonly parentUpdatedAt?: DateTime.Utc | string | null;
}): AccountModelActivitySnapshot {
  const accounts = new Map<string, MutableAccountEntry>();

  for (const provider of input.providers ?? []) {
    if (!provider.enabled) continue;
    getOrCreateAccount(accounts, {
      environmentId: input.environmentId,
      instanceId: provider.instanceId,
      provider,
      driverFallback: provider.driver,
      remote: false,
      remoteLabel: null,
    });
  }

  if (input.parentModelSelection) {
    const parentProvider = lookupProviderInMap(
      input.providersByEnvironment,
      input.environmentId,
      input.parentModelSelection.instanceId,
    );
    const parentAccount = getOrCreateAccount(accounts, {
      environmentId: input.environmentId,
      instanceId: input.parentModelSelection.instanceId,
      provider: parentProvider,
      driverFallback: parentProvider?.driver ?? null,
      remote: false,
      remoteLabel: null,
    });
    const parentModel = getOrCreateModel(
      parentAccount,
      input.parentModelSelection.model,
      parentProvider,
    );
    const parentStatus = input.parentStatus ?? "idle";
    recordActivity(parentAccount, parentModel, {
      status: parentStatus,
      updatedAtMs: toEpochMs(input.parentUpdatedAt),
      isParent: true,
    });
  }

  const seenRowKeys = new Set<string>();

  const processOverviewRow = (row: ThreadSubagentOverviewRow) => {
    if (seenRowKeys.has(row.key)) return;
    seenRowKeys.add(row.key);

    const identity = resolveSubagentRowIdentity(
      row,
      input.environmentId,
      input.providersByEnvironment,
    );
    if (!identity) return;

    const provider = lookupProviderInMap(
      input.providersByEnvironment,
      identity.environmentId,
      identity.instanceId,
    );
    const account = getOrCreateAccount(accounts, {
      environmentId: identity.environmentId,
      instanceId: identity.instanceId,
      provider,
      driverFallback: identity.driver,
      remote: identity.environmentId !== input.environmentId,
      remoteLabel: identity.remoteLabel,
    });

    const workflowMembers = collectWorkflowMembers(row);
    const displayStatus = orchestrationV2SubagentDisplayStatus({
      status: row.status,
      parked: row.rawSubagent?.parked,
    });
    const rowStatus = normalizeActivityStatus(displayStatus, row.rawSubagent?.parked);
    const rowUpdatedAtMs = activityTimestampMs(rowStatus, row);

    if (workflowMembers.length > 0) {
      let anyMemberLive = false;
      for (const member of workflowMembers) {
        const memberRawModel = isNonEmpty(member.model) ? member.model : identity.resolvedModel;
        const memberModel = getOrCreateModel(account, memberRawModel, provider);
        const memberStatus = normalizeActivityStatus(member.status);
        if (isLiveStatus(memberStatus)) anyMemberLive = true;
        const memberUpdatedAtMs = activityTimestampMs(memberStatus, member);
        recordActivity(account, memberModel, {
          status: memberStatus,
          updatedAtMs: memberUpdatedAtMs,
        });
      }
      if (!anyMemberLive && isLiveStatus(rowStatus)) {
        const wfModel = getOrCreateModel(account, identity.resolvedModel, provider);
        recordActivity(account, wfModel, {
          status: rowStatus,
          updatedAtMs: rowUpdatedAtMs,
          requestedModel: identity.requestedModel,
        });
      }
      return;
    }

    const model = getOrCreateModel(account, identity.resolvedModel, provider);
    recordActivity(account, model, {
      status: rowStatus,
      updatedAtMs: rowUpdatedAtMs,
      requestedModel: identity.requestedModel,
    });
  };

  for (const row of input.rows) {
    processOverviewRow(row);
  }
  if (input.workflowMemberDescendants) {
    for (const descendants of input.workflowMemberDescendants.values()) {
      for (const descendant of descendants) {
        processOverviewRow(descendant);
      }
    }
  }

  const summaries: AccountTabSummary[] = [];
  const allRows: ModelActivityRow[] = [];
  let totalActiveCount = 0;
  let hasRunning = false;
  let latestActiveAccountKey: string | null = null;
  let latestActiveAtMs = 0;

  for (const account of accounts.values()) {
    const modelRows: ModelActivityRow[] = [];
    let runningCount = 0;
    let waitingCount = 0;
    let pendingCount = 0;
    let failedCount = 0;

    for (const entry of account.models.values()) {
      const modelRow: ModelActivityRow = {
        environmentId: entry.environmentId,
        instanceId: entry.instanceId,
        accountKey: entry.accountKey,
        accountLabel: account.displayName,
        driver: account.driver,
        accentColor: account.accentColor,
        model: entry.model,
        displayName: entry.displayName,
        inCatalog: entry.inCatalog,
        status: entry.status,
        runningCount: entry.runningCount,
        waitingCount: entry.waitingCount,
        pendingCount: entry.pendingCount,
        failedCount: entry.failedCount,
        completedCount: entry.completedCount,
        hasParentActivity: entry.hasParentActivity,
        requestedModels: Array.from(entry.requestedModels),
        latestUpdatedAtMs: entry.latestUpdatedAtMs,
      };
      modelRows.push(modelRow);
      runningCount += entry.runningCount;
      waitingCount += entry.waitingCount;
      pendingCount += entry.pendingCount;
      failedCount += entry.failedCount;
    }

    modelRows.sort(compareModelRows);
    const activeCount = runningCount + waitingCount + pendingCount;
    totalActiveCount += activeCount;
    if (runningCount > 0) hasRunning = true;

    if (
      activeCount > 0 &&
      (latestActiveAccountKey === null || account.latestActiveAtMs > latestActiveAtMs)
    ) {
      latestActiveAtMs = account.latestActiveAtMs;
      latestActiveAccountKey = account.accountKey;
    }

    summaries.push({
      accountKey: account.accountKey,
      environmentId: account.environmentId,
      instanceId: account.instanceId,
      displayName: account.displayName,
      driver: account.driver,
      accentColor: account.accentColor,
      enabled: account.enabled,
      remote: account.remote,
      remoteLabel: account.remoteLabel,
      models: modelRows,
      runningCount,
      waitingCount,
      pendingCount,
      failedCount,
      activeCount,
      latestActiveAtMs: account.latestActiveAtMs,
    });

    for (const row of modelRows) {
      if (row.status !== "idle" || row.hasParentActivity) {
        allRows.push(row);
      }
    }
  }

  summaries.sort((a, b) => {
    if ((a.activeCount > 0) !== (b.activeCount > 0)) return a.activeCount > 0 ? -1 : 1;
    if (a.latestActiveAtMs !== b.latestActiveAtMs) return b.latestActiveAtMs - a.latestActiveAtMs;
    if (a.remote !== b.remote) return a.remote ? 1 : -1;
    return a.displayName.localeCompare(b.displayName);
  });

  allRows.sort(compareModelRows);
  const visibleAllRows = allRows.slice(0, ALL_TAB_MAX_ROWS);

  return {
    accounts: summaries,
    allRows: visibleAllRows,
    hiddenAllRowCount: Math.max(0, allRows.length - visibleAllRows.length),
    totalActiveCount,
    hasRunning,
    latestActiveAccountKey,
    latestActiveAtMs,
  };
}

function matchesModelFilterInner(
  row: ThreadSubagentOverviewRow,
  baseEnvironmentId: EnvironmentId,
  filter: ModelFilterKey,
  providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
  workflowMemberDescendants:
    | ReadonlyMap<ThreadId, ReadonlyArray<ThreadSubagentOverviewRow>>
    | undefined,
  visited: Set<string>,
): boolean {
  if (visited.has(row.key)) return false;
  visited.add(row.key);

  const identity = resolveSubagentRowIdentity(row, baseEnvironmentId, providersByEnvironment);
  if (
    identity &&
    identity.environmentId === filter.environmentId &&
    identity.instanceId === filter.instanceId &&
    identity.resolvedModel === filter.model
  ) {
    return true;
  }

  if (row.workflowGroup && identity) {
    const provider = lookupProviderInMap(
      providersByEnvironment,
      identity.environmentId,
      identity.instanceId,
    );
    const members = collectWorkflowMembers(row);
    const sameAccount =
      identity.environmentId === filter.environmentId &&
      identity.instanceId === filter.instanceId;
    if (sameAccount) {
      for (const member of members) {
        const raw = isNonEmpty(member.model) ? member.model : identity.resolvedModel;
        if (canonicalizeModelId(raw, provider) === filter.model) {
          return true;
        }
      }
    }
    if (workflowMemberDescendants) {
      for (const member of members) {
        if (member.childThreadId === null) continue;
        const descendants = workflowMemberDescendants.get(member.childThreadId as ThreadId);
        if (!descendants) continue;
        for (const descendant of descendants) {
          if (
            matchesModelFilterInner(
              descendant,
              baseEnvironmentId,
              filter,
              providersByEnvironment,
              workflowMemberDescendants,
              visited,
            )
          ) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

export function matchesModelFilter(
  row: ThreadSubagentOverviewRow,
  baseEnvironmentId: EnvironmentId,
  filter: ModelFilterKey | null,
  providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
  workflowMemberDescendants?: ReadonlyMap<ThreadId, ReadonlyArray<ThreadSubagentOverviewRow>>,
): boolean {
  if (!filter) return true;
  return matchesModelFilterInner(
    row,
    baseEnvironmentId,
    filter,
    providersByEnvironment,
    workflowMemberDescendants,
    new Set(),
  );
}

/** Filters a depth-flattened tree while keeping each match's ancestor chain once, in order. */
export function filterRowsKeepingAncestors(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  matches: (row: ThreadSubagentOverviewRow) => boolean,
): ReadonlyArray<ThreadSubagentOverviewRow> {
  const pathStack: ThreadSubagentOverviewRow[] = [];
  const emitted = new Set<string>();
  const result: ThreadSubagentOverviewRow[] = [];

  for (const row of rows) {
    pathStack.length = Math.min(pathStack.length, row.depth);
    pathStack[row.depth] = row;

    if (!matches(row)) continue;

    for (let d = 0; d <= row.depth; d += 1) {
      const ancestor = pathStack[d];
      if (!ancestor || emitted.has(ancestor.key)) continue;
      emitted.add(ancestor.key);
      result.push(ancestor);
    }
  }

  return result;
}

export function isSameModelFilter(a: ModelFilterKey | null, b: ModelFilterKey | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.environmentId === b.environmentId &&
    a.instanceId === b.instanceId &&
    a.model === b.model
  );
}

export function resolveAutoFollowTab(input: {
  readonly activeTab: string;
  readonly autoFollow: boolean;
  readonly manualOverride: boolean;
  readonly snapshot: AccountModelActivitySnapshot;
  readonly prevLatestActiveAccountKey: string | null;
}): string {
  const activeTabValid =
    input.activeTab === ALL_ACCOUNTS_TAB ||
    input.snapshot.accounts.some((account) => account.accountKey === input.activeTab);
  const safeCurrent = activeTabValid ? input.activeTab : ALL_ACCOUNTS_TAB;
  if (!input.autoFollow || input.manualOverride) return safeCurrent;
  const nextKey = input.snapshot.latestActiveAccountKey;
  if (!nextKey || nextKey === input.prevLatestActiveAccountKey) return safeCurrent;
  const exists = input.snapshot.accounts.some((account) => account.accountKey === nextKey);
  return exists ? nextKey : safeCurrent;
}
