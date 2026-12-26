import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  ALL_ACCOUNTS_TAB,
  deriveAccountModelActivity,
  filterRowsKeepingAncestors,
  makeAccountKey,
  matchesModelFilter,
  resolveAutoFollowTab,
} from "./accountModelActivity.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

const ENV_LOCAL = EnvironmentId.make("env-local");
const ENV_REMOTE = EnvironmentId.make("env-remote");
const CODEX_WORK = ProviderInstanceId.make("codex-work");
const CLAUDE_PERSONAL = ProviderInstanceId.make("claude-personal");
const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");

const at = (iso: string) => DateTime.makeUnsafe(iso);

function makeProvider(
  overrides: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "driver">,
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-26T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  } as ServerProvider;
}

function makeModel(slug: string, name = slug, aliases?: ReadonlyArray<string>) {
  return {
    slug,
    name,
    ...(aliases ? { aliases } : {}),
    isCustom: false,
    capabilities: null,
  };
}

function makeRow(
  key: string,
  overrides: Partial<ThreadSubagentOverviewRow> & {
    providerInstanceId?: ProviderInstanceId;
    driver?: ProviderDriverKind;
    model?: string | null;
    modelSelectionModel?: string;
    executedModel?: string;
    parked?: true;
    remoteChild?: { environmentId: EnvironmentId; threadId: ThreadId; label: string };
  } = {},
): ThreadSubagentOverviewRow {
  const {
    providerInstanceId = CODEX_WORK,
    driver = CODEX,
    model = "gpt-5",
    modelSelectionModel,
    executedModel,
    parked,
    remoteChild,
    ...rowOverrides
  } = overrides;
  const startedAt = rowOverrides.startedAt ?? at("2026-12-26T10:00:00.000Z");
  const updatedAt = rowOverrides.updatedAt ?? at("2026-12-26T10:00:00.000Z");
  const status = rowOverrides.status ?? "running";
  const modelSelection = modelSelectionModel
    ? { instanceId: providerInstanceId, model: modelSelectionModel }
    : undefined;
  const subagent = {
    id: NodeId.make(key),
    threadId: ThreadId.make("parent-thread"),
    runId: null,
    parentNodeId: NodeId.make("root"),
    origin: "provider_native" as const,
    createdBy: "agent" as const,
    driver,
    providerInstanceId,
    providerThreadId: null,
    childThreadId: rowOverrides.childThreadId ?? null,
    ...(remoteChild ? { remoteChild } : {}),
    nativeTaskRef: null,
    prompt: "test",
    title: key,
    model,
    ...(modelSelection ? { modelSelection } : {}),
    ...(executedModel !== undefined ? { executedModel } : {}),
    ...(parked ? { parked } : {}),
    status,
    result: null,
    startedAt,
    completedAt: status === "completed" ? updatedAt : null,
    updatedAt,
    promptOmitted: undefined,
    resultOmitted: undefined,
  };

  return {
    key,
    depth: 0,
    parentThreadId: ThreadId.make("parent-thread"),
    childThreadId: null,
    subagent: subagent as unknown as ThreadSubagentOverviewRow["subagent"],
    rawSubagent: subagent as unknown as ThreadSubagentOverviewRow["rawSubagent"],
    childShell: null,
    workflowGroup: null,
    stopTarget: null,
    status,
    active: status === "running" || status === "waiting" || status === "pending",
    subtreeActive: status === "running" || status === "waiting" || status === "pending",
    childCount: 0,
    startedAt,
    completedAt: status === "completed" ? updatedAt : null,
    updatedAt,
    sortTimeMs: DateTime.toEpochMillis(updatedAt),
    ...rowOverrides,
  };
}

describe("deriveAccountModelActivity", () => {
  it("attributes workflow members once and falls back when only the workflow is live", () => {
    const claude = makeProvider({
      instanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      displayName: "Claude",
      models: [makeModel("opus", "Opus"), makeModel("haiku", "Haiku")],
    });
    const wfRow = makeRow("wf-1", {
      providerInstanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      model: "opus",
      status: "running",
      workflowGroup: {
        phases: [
          {
            members: [
              {
                childThreadId: "member-1",
                model: "opus",
                status: "running",
                startedAt: "2026-12-26T10:00:00.000Z",
                completedAt: null,
                updatedAt: "2026-12-26T10:01:00.000Z",
              },
            ],
          },
        ],
        unphasedMembers: [
          {
            childThreadId: null,
            model: "   ",
            status: "completed",
            startedAt: "2026-12-26T09:59:00.000Z",
            completedAt: "2026-12-26T09:59:30.000Z",
            updatedAt: "2026-12-26T09:59:30.000Z",
          },
        ],
      } as unknown as ThreadSubagentOverviewRow["workflowGroup"],
    });
    const settledMembersLiveWf = makeRow("wf-2", {
      providerInstanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      model: "haiku",
      status: "running",
      workflowGroup: {
        phases: [],
        unphasedMembers: [
          {
            childThreadId: null,
            model: "haiku",
            status: "completed",
            startedAt: "2026-12-26T09:58:00.000Z",
            completedAt: "2026-12-26T09:58:30.000Z",
            updatedAt: "2026-12-26T09:58:30.000Z",
          },
        ],
      } as unknown as ThreadSubagentOverviewRow["workflowGroup"],
    });

    const snapshot = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [claude],
      providersByEnvironment: new Map([[ENV_LOCAL, [claude]]]),
      rows: [wfRow, settledMembersLiveWf],
    });

    const opus = snapshot.accounts[0]?.models.find((m) => m.model === "opus");
    const haiku = snapshot.accounts[0]?.models.find((m) => m.model === "haiku");
    expect(opus).toMatchObject({ runningCount: 1, completedCount: 1 });
    expect(haiku).toMatchObject({ runningCount: 1, completedCount: 1 });
  });

  it("counts workflowMemberDescendants and keeps the workflow ancestor when filtering", () => {
    const codex = makeProvider({
      instanceId: CODEX_WORK,
      driver: CODEX,
      models: [makeModel("gpt-5")],
    });
    const claude = makeProvider({
      instanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      models: [makeModel("opus")],
    });
    const memberThreadId = ThreadId.make("member-thread-1");
    const wfRow = makeRow("wf-root", {
      depth: 0,
      providerInstanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      model: "opus",
      status: "running",
      workflowGroup: {
        phases: [
          {
            members: [
              {
                childThreadId: memberThreadId,
                model: "opus",
                status: "running",
                startedAt: "2026-12-26T10:00:00.000Z",
                completedAt: null,
                updatedAt: "2026-12-26T10:00:00.000Z",
              },
            ],
          },
        ],
        unphasedMembers: [],
      } as unknown as ThreadSubagentOverviewRow["workflowGroup"],
    });
    const descendant = makeRow("desc-1", {
      depth: 0,
      providerInstanceId: CODEX_WORK,
      driver: CODEX,
      model: "gpt-5",
      status: "running",
    });
    const descendants = new Map([[memberThreadId, [descendant]]]);
    const providersByEnvironment = new Map([[ENV_LOCAL, [codex, claude]]]);

    const snapshot = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [codex, claude],
      providersByEnvironment,
      rows: [wfRow],
      workflowMemberDescendants: descendants,
    });
    const codexAcc = snapshot.accounts.find((a) => a.instanceId === CODEX_WORK);
    expect(codexAcc?.runningCount).toBe(1);

    const filter = { environmentId: ENV_LOCAL, instanceId: CODEX_WORK, model: "gpt-5" };
    const filtered = filterRowsKeepingAncestors([wfRow], (row) =>
      matchesModelFilter(row, ENV_LOCAL, filter, providersByEnvironment, descendants),
    );
    expect(filtered.map((r) => r.key)).toEqual(["wf-root"]);
  });

  it("keeps live row sort/follow timestamp stable when only updatedAt changes", () => {
    const codex = makeProvider({
      instanceId: CODEX_WORK,
      driver: CODEX,
      models: [makeModel("gpt-5")],
    });
    const claude = makeProvider({
      instanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      models: [makeModel("opus")],
    });
    const providersByEnvironment = new Map([[ENV_LOCAL, [codex, claude]]]);
    const olderLive = makeRow("old-live", {
      providerInstanceId: CODEX_WORK,
      driver: CODEX,
      model: "gpt-5",
      status: "running",
      startedAt: at("2026-12-26T10:00:00.000Z"),
      updatedAt: at("2026-12-26T10:09:00.000Z"),
    });
    const newerLive = makeRow("new-live", {
      providerInstanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      model: "opus",
      status: "running",
      startedAt: at("2026-12-26T10:05:00.000Z"),
      updatedAt: at("2026-12-26T10:05:01.000Z"),
    });

    const s1 = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [codex, claude],
      providersByEnvironment,
      rows: [olderLive, newerLive],
    });
    const s2 = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [codex, claude],
      providersByEnvironment,
      rows: [
        makeRow("old-live", {
          providerInstanceId: CODEX_WORK,
          driver: CODEX,
          model: "gpt-5",
          status: "running",
          startedAt: at("2026-12-26T10:00:00.000Z"),
          updatedAt: at("2026-12-26T10:20:00.000Z"),
        }),
        newerLive,
      ],
    });

    expect(s1.latestActiveAccountKey).toBe(makeAccountKey(ENV_LOCAL, CLAUDE_PERSONAL));
    expect(s2.latestActiveAccountKey).toBe(makeAccountKey(ENV_LOCAL, CLAUDE_PERSONAL));
    expect(s1.latestActiveAtMs).toBe(s2.latestActiveAtMs);
  });

  it("merges model aliases into catalog slugs and agrees with matchesModelFilter", () => {
    const claude = makeProvider({
      instanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      models: [makeModel("claude-sonnet-4", "Sonnet 4", ["sonnet-latest"])],
    });
    const providersByEnvironment = new Map([[ENV_LOCAL, [claude]]]);
    const row = makeRow("alias-row", {
      providerInstanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      model: "Freeform Label",
      modelSelectionModel: "sonnet-latest",
      status: "running",
    });

    const snapshot = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [claude],
      providersByEnvironment,
      rows: [row],
    });

    expect(snapshot.accounts[0]?.models).toHaveLength(1);
    expect(snapshot.accounts[0]?.models[0]).toMatchObject({
      model: "claude-sonnet-4",
      inCatalog: true,
      runningCount: 1,
      requestedModels: [],
    });
    expect(
      matchesModelFilter(
        row,
        ENV_LOCAL,
        { environmentId: ENV_LOCAL, instanceId: CLAUDE_PERSONAL, model: "claude-sonnet-4" },
        providersByEnvironment,
      ),
    ).toBe(true);
  });

  it("treats parked idle as waiting and isolates remote environments", () => {
    const localCodex = makeProvider({
      instanceId: CODEX_WORK,
      driver: CODEX,
      displayName: "Local",
      models: [makeModel("gpt-5")],
    });
    const remoteCodex = makeProvider({
      instanceId: CODEX_WORK,
      driver: CODEX,
      displayName: "Remote",
      models: [makeModel("gpt-5")],
    });
    const snapshot = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [localCodex],
      providersByEnvironment: new Map([
        [ENV_LOCAL, [localCodex]],
        [ENV_REMOTE, [remoteCodex]],
      ]),
      rows: [
        makeRow("local-parked", { status: "idle", parked: true }),
        makeRow("remote-run", {
          status: "running",
          remoteChild: {
            environmentId: ENV_REMOTE,
            threadId: ThreadId.make("remote-t1"),
            label: "box",
          },
        }),
      ],
    });

    const localAcc = snapshot.accounts.find(
      (a) => a.accountKey === makeAccountKey(ENV_LOCAL, CODEX_WORK),
    );
    const remoteAcc = snapshot.accounts.find(
      (a) => a.accountKey === makeAccountKey(ENV_REMOTE, CODEX_WORK),
    );
    expect(localAcc?.waitingCount).toBe(1);
    expect(localAcc?.runningCount).toBe(0);
    expect(remoteAcc?.runningCount).toBe(1);
    expect(snapshot.hasRunning).toBe(true);
  });
});

describe("filterRowsKeepingAncestors and resolveAutoFollowTab", () => {
  it("emits matching rows with their ancestor chain once in preorder", () => {
    const root = makeRow("root", { depth: 0 });
    const childA = makeRow("child-a", { depth: 1 });
    const grandChild = makeRow("grand", { depth: 2 });
    const otherRoot = makeRow("other", { depth: 0 });

    const out = filterRowsKeepingAncestors(
      [root, childA, grandChild, otherRoot],
      (row) => row.key === "grand" || row.key === "child-a",
    );
    expect(out.map((r) => r.key)).toEqual(["root", "child-a", "grand"]);
  });

  it("auto-follows on first mount when prevLatestActiveAccountKey is null", () => {
    const claude = makeProvider({
      instanceId: CLAUDE_PERSONAL,
      driver: CLAUDE,
      models: [makeModel("opus")],
    });
    const snapshot = deriveAccountModelActivity({
      environmentId: ENV_LOCAL,
      providers: [claude],
      providersByEnvironment: new Map([[ENV_LOCAL, [claude]]]),
      rows: [makeRow("r1", { providerInstanceId: CLAUDE_PERSONAL, driver: CLAUDE, model: "opus" })],
    });
    expect(
      resolveAutoFollowTab({
        activeTab: ALL_ACCOUNTS_TAB,
        autoFollow: true,
        manualOverride: false,
        snapshot,
        prevLatestActiveAccountKey: null,
      }),
    ).toBe(makeAccountKey(ENV_LOCAL, CLAUDE_PERSONAL));
  });
});
