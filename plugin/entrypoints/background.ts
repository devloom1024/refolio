import { defineBackground } from "wxt/utils/define-background";
import {
  checkStudioHealth,
  deserializeSourcesFromTransport,
  discoverLocalStudio,
  normalizeBaseUrl,
  pollLocalPairing,
  pushSourcesToStudio,
  requestLocalPairing,
  verifyStudioToken,
  type StudioConnectionState,
  type StudioProfile,
  type TransportSourceConversation
} from "../src/extension/studio-client";

const PROFILES_STORAGE_KEY = "refolio_profiles_v1";
const ACTIVE_PROFILE_KEY = "refolio_active_profile_v1";

const DEFAULT_LOCAL_PROFILE: StudioProfile = {
  id: "local-auto",
  name: "本地 Studio（自动发现）",
  kind: "local",
  url: "http://127.0.0.1:18475"
};

declare const chrome: {
  sidePanel?: { setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void> };
  storage?: {
    local: {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
  runtime: {
    onMessage: {
      addListener(
        listener: (message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => boolean | void
      ): void;
    };
  };
};

type StoredState = {
  profiles: StudioProfile[];
  activeProfileId: string;
};

async function loadProfiles(): Promise<StoredState> {
  try {
    const raw = await chrome.storage?.local.get([PROFILES_STORAGE_KEY, ACTIVE_PROFILE_KEY]);
    const list = Array.isArray(raw?.[PROFILES_STORAGE_KEY])
      ? (raw![PROFILES_STORAGE_KEY] as StudioProfile[])
      : [];
    const hasLocal = list.some((p) => p.id === DEFAULT_LOCAL_PROFILE.id);
    const profiles = hasLocal ? list : [DEFAULT_LOCAL_PROFILE, ...list];
    const activeId = typeof raw?.[ACTIVE_PROFILE_KEY] === "string" && profiles.some((p) => p.id === raw[ACTIVE_PROFILE_KEY])
      ? (raw![ACTIVE_PROFILE_KEY] as string)
      : DEFAULT_LOCAL_PROFILE.id;
    return { profiles, activeProfileId: activeId };
  } catch {
    return { profiles: [DEFAULT_LOCAL_PROFILE], activeProfileId: DEFAULT_LOCAL_PROFILE.id };
  }
}

async function saveProfiles(state: StoredState): Promise<void> {
  try {
    await chrome.storage?.local.set({
      [PROFILES_STORAGE_KEY]: state.profiles,
      [ACTIVE_PROFILE_KEY]: state.activeProfileId
    });
  } catch {
    // Ignore storage errors in non-extension contexts.
  }
}

async function resolveConnectionState(): Promise<StudioConnectionState> {
  const state = await loadProfiles();
  let active = state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0]!;

  if (active.kind === "local") {
    const discovered = await discoverLocalStudio();
    if (!discovered) {
      return {
        status: "offline",
        activeProfile: active,
        profiles: state.profiles
      };
    }

    // Update detected URL / instanceId; clear stale token if instanceId changed.
    const instanceChanged = Boolean(active.instanceId && active.instanceId !== discovered.health.instanceId);
    const updated: StudioProfile = {
      ...active,
      url: discovered.url,
      instanceId: discovered.health.instanceId,
      token: instanceChanged ? undefined : active.token
    };
    if (updated.url !== active.url || updated.instanceId !== active.instanceId || instanceChanged) {
      active = updated;
      const nextProfiles = state.profiles.map((p) => (p.id === active.id ? active : p));
      await saveProfiles({ profiles: nextProfiles, activeProfileId: active.id });
      state.profiles = nextProfiles;
    }

    if (!active.token) {
      return {
        status: "needs-pair",
        activeProfile: active,
        profiles: state.profiles,
        health: discovered.health
      };
    }

    const check = await verifyStudioToken(active.url, active.token);
    if (check.status === "valid") {
      return {
        status: "connected",
        activeProfile: active,
        profiles: state.profiles,
        health: discovered.health
      };
    }
    if (check.status === "error") {
      return {
        status: "offline",
        activeProfile: active,
        profiles: state.profiles,
        health: discovered.health,
        error: "无法校验本地 Studio 连接状态，请重试"
      };
    }
    return {
      status: "needs-pair",
      activeProfile: active,
      profiles: state.profiles,
      health: discovered.health
    };
  }

  // Remote Studio profile
  const health = await checkStudioHealth(active.url, globalThis.fetch, 3000);
  if (!health) {
    return {
      status: "offline",
      activeProfile: active,
      profiles: state.profiles,
      error: "无法连接到远程 Studio"
    };
  }
  if (!active.token) {
    return {
      status: "unauthorized",
      activeProfile: active,
      profiles: state.profiles,
      health,
      error: "请配置远程 Studio API Token"
    };
  }
  const check = await verifyStudioToken(active.url, active.token);
  if (check.status === "valid") {
    return {
      status: "connected",
      activeProfile: active,
      profiles: state.profiles,
      health
    };
  }
  if (check.status === "error") {
    return {
      status: "offline",
      activeProfile: active,
      profiles: state.profiles,
      health,
      error: "无法校验远程 Studio 连接状态，请检查网络"
    };
  }
  return {
    status: "unauthorized",
    activeProfile: active,
    profiles: state.profiles,
    health,
    error: "远程 API Token 无效或已失效"
  };
}

type StudioBgMessage =
  | { type: "STUDIO_GET_STATUS" }
  | { type: "STUDIO_START_PAIR"; clientName?: string }
  | { type: "STUDIO_POLL_PAIR"; id: string }
  | { type: "STUDIO_PUSH_SOURCES"; sources: TransportSourceConversation[] }
  | { type: "STUDIO_SELECT_PROFILE"; profileId: string }
  | { type: "STUDIO_SAVE_PROFILE"; profile: Omit<StudioProfile, "id"> & { id?: string } }
  | { type: "STUDIO_DELETE_PROFILE"; profileId: string };

function isStudioBgMessage(value: unknown): value is StudioBgMessage {
  return Boolean(
    value &&
    typeof value === "object" &&
    typeof (value as { type?: unknown }).type === "string" &&
    (value as { type: string }).type.startsWith("STUDIO_")
  );
}

async function handleStudioMessage(msg: StudioBgMessage): Promise<unknown> {
  switch (msg.type) {
    case "STUDIO_GET_STATUS":
      return { ok: true, state: await resolveConnectionState() };

    case "STUDIO_START_PAIR": {
      const conn = await resolveConnectionState();
      if (conn.status === "offline" || conn.activeProfile.kind !== "local") {
        return { ok: false, error: "未检测到运行中的本地 Studio" };
      }
      const res = await requestLocalPairing(conn.activeProfile.url, msg.clientName || "Chrome Extension");
      return { ok: true, pair: res };
    }

    case "STUDIO_POLL_PAIR": {
      const state = await loadProfiles();
      const active = state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0]!;
      if (active.kind !== "local") return { ok: false, error: "已切换连接，配对已取消" };
      const res = await pollLocalPairing(active.url, msg.id);
      if (res.status === "approved" && res.token) {
        const nextProfiles = state.profiles.map((p) =>
          p.id === active.id
            ? { ...p, token: res.token, instanceId: res.instanceId }
            : p
        );
        await saveProfiles({ profiles: nextProfiles, activeProfileId: active.id });
      }
      return { ok: true, poll: res };
    }

    case "STUDIO_PUSH_SOURCES": {
      const conn = await resolveConnectionState();
      if (conn.status !== "connected" || !conn.activeProfile.token) {
        return {
          ok: false,
          errorCode: conn.status === "needs-pair" ? "NEEDS_PAIR" : conn.status === "unauthorized" ? "UNAUTHORIZED" : "OFFLINE",
          error: conn.status === "needs-pair"
            ? "请先完成与本地 Studio 的配对授权"
            : conn.status === "unauthorized"
              ? "请配置有效的 Studio API Token"
              : "未检测到运行中的 Studio"
        };
      }
      const sources = deserializeSourcesFromTransport(msg.sources || []);
      const result = await pushSourcesToStudio(conn.activeProfile.url, conn.activeProfile.token, sources);
      return { ok: true, result };
    }

    case "STUDIO_SELECT_PROFILE": {
      const state = await loadProfiles();
      if (state.profiles.some((p) => p.id === msg.profileId)) {
        await saveProfiles({ profiles: state.profiles, activeProfileId: msg.profileId });
      }
      return { ok: true, state: await resolveConnectionState() };
    }

    case "STUDIO_SAVE_PROFILE": {
      const state = await loadProfiles();
      const id = msg.profile.id?.trim() || `remote-${Date.now()}`;
      const cleanProfile: StudioProfile = {
        id,
        name: msg.profile.name.trim() || "远程 Studio",
        kind: msg.profile.kind,
        url: normalizeBaseUrl(msg.profile.url),
        token: msg.profile.token?.trim() || undefined,
        instanceId: msg.profile.instanceId
      };
      const exists = state.profiles.some((p) => p.id === id);
      const nextProfiles = exists
        ? state.profiles.map((p) => (p.id === id ? cleanProfile : p))
        : [...state.profiles, cleanProfile];
      await saveProfiles({ profiles: nextProfiles, activeProfileId: id });
      return { ok: true, state: await resolveConnectionState() };
    }

    case "STUDIO_DELETE_PROFILE": {
      if (msg.profileId === DEFAULT_LOCAL_PROFILE.id) {
        return { ok: false, error: "不能删除默认本地配置" };
      }
      const state = await loadProfiles();
      const nextProfiles = state.profiles.filter((p) => p.id !== msg.profileId);
      const nextActive = state.activeProfileId === msg.profileId ? DEFAULT_LOCAL_PROFILE.id : state.activeProfileId;
      await saveProfiles({ profiles: nextProfiles, activeProfileId: nextActive });
      return { ok: true, state: await resolveConnectionState() };
    }
  }
}

export default defineBackground(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isStudioBgMessage(message)) return undefined;
    void handleStudioMessage(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Studio request failed"
        });
      });
    return true;
  });
});
