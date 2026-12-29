import { create } from 'zustand';
import { toast } from 'sonner';
import {
  api,
  connectSseStream,
  type ArmDropPayload,
  type UpdateDropPolicyPayload,
  type UpdateSettingsPayload,
} from '../lib/api';
import { playArmedChime, playCfSentChime, playSafetyHaltChime } from '../lib/audio';
import { parseIsoToMs } from '../lib/format';
import type {
  AppSettings,
  BuyerSessionStatus,
  DetectedPostRecord,
  DropRunSummary,
  DropStatus,
  NavDestination,
  Shop,
  ThemeMode,
} from '../types';

const DEFAULT_DROP_STATUS: DropStatus = {
  state: 'IDLE',
  runId: null,
  shopId: null,
  shopHandle: null,
  scheduledStartAt: null,
  targetTimeMs: null,
  windowDurationMs: 600_000,
  windowDurationMin: 10,
  windowEndsAt: null,
  windowEndsAtMs: null,
  dryRunMode: true,
  dryRun: true,
  maxItemCap: 2,
  unlimitedMode: false,
  detectedCount: 0,
  queuedCount: 0,
  sentCount: 0,
  watchingCount: 0,
  baselineCount: 0,
  haltSignal: null,
};

const DEFAULT_SETTINGS: AppSettings = {
  pollIntervalMs: 1200,
  pollJitterMs: 300,
  staggerMinMs: 400,
  staggerMaxMs: 800,
  captionEditWatcherEnabled: true,
  captionEditWatchMs: 15_000,
  captionEditWatcherSec: 15,
  defaultDropWindowMinutes: 10,
  defaultWindowDurationMin: 10,
  ollamaEnabled: false,
  ollamaEndpoint: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:3b',
  ollamaTimeoutMs: 2500,
  audioChimeEnabled: true,
  osAlertEnabled: true,
  desktopChimeEnabled: true,
  discordWebhookConfigured: false,
  discordWebhookPreview: null,
  discordWebhookMasked: null,
  lineWebhookConfigured: false,
  lineWebhookPreview: null,
  lineWebhookMasked: null,
  lineTargetConfigured: false,
};

const DEFAULT_SESSION: BuyerSessionStatus = {
  state: 'logged_out',
  username: null,
  browserOpen: false,
  lastCheckedAt: null,
  message: null,
};

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const stored = window.localStorage.getItem('psmile-theme');
    if (stored === 'dark' || stored === 'light') return stored;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore
  }
  return 'light';
}

function applyTheme(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
  try {
    window.localStorage.setItem('psmile-theme', theme);
  } catch {
    // ignore
  }
}

interface AppStoreState {
  theme: ThemeMode;
  activeView: NavDestination;
  bootstrapped: boolean;
  backendOnline: boolean;
  sseConnected: boolean;
  serverClockOffsetMs: number;

  shops: Shop[];
  selectedShopId: string | null;
  testerInitialShopId: string | null;
  settings: AppSettings;
  session: BuyerSessionStatus;
  dropStatus: DropStatus;
  feedPosts: DetectedPostRecord[];
  runs: DropRunSummary[];
  runHistoryOpen: boolean;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveView: (view: NavDestination) => void;
  openTesterForShop: (shopId: string) => void;
  setSelectedShopId: (shopId: string | null) => void;
  setRunHistoryOpen: (open: boolean) => void;

  bootstrap: () => Promise<void>;
  refreshShops: () => Promise<void>;
  refreshSession: (activeCheck?: boolean) => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshRuns: () => Promise<void>;

  launchLoginBrowser: () => Promise<void>;
  focusBrowser: () => Promise<void>;

  armDrop: (payload: ArmDropPayload) => Promise<boolean>;
  updateLivePolicy: (payload: UpdateDropPolicyPayload) => Promise<void>;
  disarmDrop: () => Promise<void>;
  triggerKillSwitch: () => Promise<void>;
  clearSafetyHalt: () => Promise<void>;
  saveSettings: (payload: UpdateSettingsPayload) => Promise<boolean>;

  connectRealtime: () => () => void;
  clearFeed: () => void;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  theme: getInitialTheme(),
  activeView: 'cockpit',
  bootstrapped: false,
  backendOnline: false,
  sseConnected: false,
  serverClockOffsetMs: 0,

  shops: [],
  selectedShopId: null,
  testerInitialShopId: null,
  settings: DEFAULT_SETTINGS,
  session: DEFAULT_SESSION,
  dropStatus: DEFAULT_DROP_STATUS,
  feedPosts: [],
  runs: [],
  runHistoryOpen: false,

  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },

  toggleTheme: () => {
    const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    set({ theme: next });
  },

  setActiveView: (view) => set({ activeView: view }),

  openTesterForShop: (shopId) =>
    set({ testerInitialShopId: shopId, activeView: 'tester' }),

  setSelectedShopId: (shopId) => set({ selectedShopId: shopId }),

  setRunHistoryOpen: (open) => {
    set({ runHistoryOpen: open });
    if (open) {
      void get().refreshRuns();
    }
  },

  clearFeed: () => set({ feedPosts: [] }),

  bootstrap: async () => {
    const [, shopsRes, settingsRes, sessionRes, dropRes, runsRes] = await Promise.allSettled([
      api.health(),
      api.listShops(),
      api.getSettings(),
      api.getSession(),
      api.getDropStatus(),
      api.listDropRuns(),
    ]);

    const anyOk = [shopsRes, settingsRes, sessionRes, dropRes, runsRes].some(
      (r) => r.status === 'fulfilled',
    );

    const shops = shopsRes.status === 'fulfilled' ? shopsRes.value : get().shops;
    const settings = settingsRes.status === 'fulfilled' ? settingsRes.value : get().settings;
    const session = sessionRes.status === 'fulfilled' ? sessionRes.value : get().session;
    const dropStatus =
      dropRes.status === 'fulfilled' ? dropRes.value.status : get().dropStatus;
    const initialPosts =
      dropRes.status === 'fulfilled' && dropRes.value.posts
        ? dropRes.value.posts
        : get().feedPosts;
    const runs = runsRes.status === 'fulfilled' ? runsRes.value : get().runs;

    const currentSelected = get().selectedShopId;
    const validSelected =
      currentSelected && shops.some((s) => s.id === currentSelected)
        ? currentSelected
        : dropStatus.shopId && shops.some((s) => s.id === dropStatus.shopId)
          ? dropStatus.shopId
          : shops[0]?.id ?? null;

    set({
      bootstrapped: true,
      backendOnline: anyOk,
      shops,
      selectedShopId: validSelected,
      settings,
      session,
      dropStatus,
      feedPosts: initialPosts,
      runs,
    });
  },

  refreshShops: async () => {
    try {
      const shops = await api.listShops();
      const current = get().selectedShopId;
      const nextSelected =
        current && shops.some((s) => s.id === current) ? current : shops[0]?.id ?? null;
      set({ shops, selectedShopId: nextSelected, backendOnline: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load Shops');
    }
  },

  refreshSession: async (activeCheck = false) => {
    try {
      const session = activeCheck ? await api.checkSession() : await api.getSession();
      set({ session, backendOnline: true });
      if (activeCheck) {
        if (session.state === 'logged_in') {
          toast.success(
            `Buyer Session active${session.username ? ` (@${session.username})` : ''}`,
          );
        } else if (session.state === 'checkpoint_required') {
          toast.error('Instagram checkpoint required — focus browser window to resolve');
        } else {
          toast.warning('Buyer Session is logged out');
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to check Buyer Session');
    }
  },

  refreshSettings: async () => {
    try {
      const settings = await api.getSettings();
      set({ settings, backendOnline: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load settings');
    }
  },

  refreshRuns: async () => {
    try {
      const runs = await api.listDropRuns();
      set({ runs, backendOnline: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load Drop run history');
    }
  },

  launchLoginBrowser: async () => {
    try {
      toast.info('Launching persistent Chromium Buyer Session for Instagram login...');
      const session = await api.launchSession();
      set({ session });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to launch Instagram browser');
    }
  },

  focusBrowser: async () => {
    try {
      await api.focusSession();
      toast.info('Focused Instagram browser window');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not focus browser window');
    }
  },

  armDrop: async (payload) => {
    const prevRunId = get().dropStatus.runId;
    // Clear previous run's feed BEFORE awaiting so SSE posts arriving during initial poll are preserved
    set({ feedPosts: [] });

    try {
      const status = await api.armDrop(payload);
      set((state) => ({
        dropStatus: status,
        feedPosts: status.runId
          ? state.feedPosts.filter((p) => !p.runId || p.runId === status.runId)
          : state.feedPosts.filter((p) => !prevRunId || p.runId !== prevRunId),
      }));

      if (status.state === 'SAFETY_HALT') {
        if (get().settings.desktopChimeEnabled) {
          playSafetyHaltChime();
        }
        const haltReason =
          status.haltSignal?.message ??
          status.haltSignal?.reason ??
          'Safety Halt triggered while arming Drop Window';
        toast.error(`Safety Halt: ${haltReason}`, { duration: 8000 });
        return false;
      }

      if (status.state === 'DISARMED' || status.state === 'IDLE') {
        toast.warning(status.disarmReason ?? 'Drop Window did not remain armed');
        return false;
      }

      if (get().settings.desktopChimeEnabled) {
        playArmedChime();
      }
      const modeTag = payload.dryRunMode
        ? 'Dry-Run Mode'
        : payload.unlimitedMode
          ? 'Unlimited Mode'
          : `Cap ${payload.maxItemCap}`;
      toast.success(
        payload.armNow
          ? `Drop Window armed immediately (${modeTag})`
          : `Drop Window scheduled for ${payload.targetTime ?? 'target time'} (${modeTag})`,
      );
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to arm Drop Window');
      return false;
    }
  },

  updateLivePolicy: async (payload) => {
    try {
      const status = await api.updateDropPolicy(payload);
      set({ dropStatus: status });
      if (payload.unlimitedMode !== undefined) {
        if (payload.unlimitedMode) {
          toast.warning('Unlimited Mode ON — Max Item Cap overridden for this Drop Window');
        } else {
          toast.info(`Unlimited Mode OFF — Max Item Cap (${status.maxItemCap}) active`);
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update CF Policy');
    }
  },

  disarmDrop: async () => {
    try {
      const status = await api.disarmDrop();
      set({ dropStatus: status });
      toast.info('Drop Window disarmed');
      void get().refreshRuns();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disarm Drop Window');
    }
  },

  triggerKillSwitch: async () => {
    try {
      const status = await api.killSwitch();
      set({ dropStatus: status });
      if (get().settings.desktopChimeEnabled) {
        playSafetyHaltChime();
      }
      toast.error('Kill-Switch engaged — Drop Window halted and queued comments cancelled', {
        duration: 8000,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kill-Switch request failed');
    }
  },

  clearSafetyHalt: async () => {
    try {
      const status = await api.clearHalt();
      set({ dropStatus: status });
      toast.success('Safety Halt cleared — engine returned to Idle');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to clear Safety Halt');
    }
  },

  saveSettings: async (payload) => {
    try {
      const settings = await api.updateSettings(payload);
      set({ settings });
      toast.success('Settings saved');
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save settings');
      return false;
    }
  },

  connectRealtime: () => {
    return connectSseStream({
      onOpen: () => {
        set({ sseConnected: true, backendOnline: true });
      },
      onError: () => {
        set({ sseConnected: false });
      },
      onState: (status) => {
        const prevState = get().dropStatus.state;
        set({ dropStatus: status, backendOnline: true });
        if (prevState !== 'SAFETY_HALT' && status.state === 'SAFETY_HALT') {
          if (get().settings.desktopChimeEnabled) {
            playSafetyHaltChime();
          }
          toast.error(
            `Safety Halt: ${status.haltSignal?.message ?? status.haltSignal?.reason ?? 'Polling stopped immediately'}`,
            { duration: 10000 },
          );
        }
        if (
          (prevState === 'ARMED_BURST' || prevState === 'PRE_WARM') &&
          status.state === 'DISARMED'
        ) {
          void get().refreshRuns();
        }
      },
      onPost: (post) => {
        set((state) => {
          const idx = state.feedPosts.findIndex((p) => p.postPk === post.postPk);
          let next: DetectedPostRecord[];
          if (idx >= 0) {
            next = [...state.feedPosts];
            next[idx] = post;
          } else {
            next = [post, ...state.feedPosts].slice(0, 120);
          }
          return { feedPosts: next };
        });

        if (
          post.outcome === 'sent' ||
          post.outcome === 'dry_run' ||
          post.outcome === 'dry_run_sent'
        ) {
          if (get().settings.desktopChimeEnabled) {
            playCfSentChime();
          }
          const codeLabel = post.extraction.code ? ` "${post.extraction.code}"` : '';
          toast.success(
            post.outcome === 'sent'
              ? `Reservation Comment sent:${codeLabel}`
              : `Dry-Run CF logged:${codeLabel}`,
          );
        }
      },
      onSession: (session) => {
        set({ session });
      },
      onHalt: (payload) => {
        if (payload.status) {
          set({ dropStatus: payload.status });
        } else if (payload.signal || payload.reason || payload.message) {
          set((s) => ({
            dropStatus: {
              ...s.dropStatus,
              state: 'SAFETY_HALT',
              haltSignal: payload.signal ?? {
                reason: payload.reason ?? 'safety_halt',
                message: payload.message ?? payload.reason ?? 'Safety Halt triggered',
                detectedAt: new Date().toISOString(),
              },
            },
          }));
        }
        if (get().settings.desktopChimeEnabled) {
          playSafetyHaltChime();
        }
        toast.error(
          `Safety Halt: ${payload.signal?.message ?? payload.message ?? payload.signal?.reason ?? payload.reason ?? 'Action required in browser'}`,
          { duration: 10000 },
        );
      },
      onAlert: (payload) => {
        if (
          payload.severity === 'critical' ||
          payload.severity === 'error' ||
          payload.type === 'safety_halt'
        ) {
          toast.error(payload.message ?? payload.title ?? 'Alert triggered');
        } else if (payload.severity === 'warning' || payload.severity === 'warn') {
          toast.warning(payload.message ?? payload.title ?? 'Notice');
        } else if (payload.message) {
          toast.info(payload.message);
        }
      },
      onHeartbeat: (payload) => {
        const serverMs =
          typeof payload.nowMs === 'number'
            ? payload.nowMs
            : parseIsoToMs(payload.timestamp);
        if (typeof serverMs === 'number') {
          set({ serverClockOffsetMs: serverMs - Date.now(), sseConnected: true });
        }
      },
    });
  },
}));
