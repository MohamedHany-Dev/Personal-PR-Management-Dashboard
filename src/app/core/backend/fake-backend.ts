import {
  AccessibleRepository,
  Activity,
  AppError,
  AvatarImage,
  Connection,
  DISCONNECTED,
  Label,
  LabelInput,
  LocalData,
  MonitoredRepository,
  PastPullRequest,
  Priority,
  PullRequest,
  RepositorySelection,
  Settings,
  SyncStatus,
  TokenPage,
  WidgetView,
} from '../models';
import { Backend } from './backend';

/**
 * PRFlow without the Rust side: everything lives in memory. Used by the unit
 * tests and by `npm run start:demo`. The desktop app never contains it.
 */
export class FakeBackend extends Backend {
  account: Connection = {
    isConnected: true,
    login: 'mona',
    name: 'Mona Lisa',
    tokenKind: 'fine_grained',
    isTokenRejected: false,
  };
  prs: PullRequest[] = [];
  avatarImages: AvatarImage[] = [];
  activity: Activity[] = [];
  past: PastPullRequest[] = [];
  accessible: AccessibleRepository[] = [];
  organizationsLeftOut = 0;
  monitored: MonitoredRepository[] = [];
  labelList: Label[] = [];
  preferences: Settings = {
    syncIntervalMinutes: 10,
    staleAfterDays: 7,
    theme: 'dark',
    showWidget: true,
    announceNew: true,
  };
  status: SyncStatus = {
    isRunning: false,
    done: 0,
    total: 0,
    currentRepository: null,
    lastSuccessAt: null,
    nextSyncAt: null,
    error: null,
    rateLimit: null,
  };
  syncRequests = 0;
  openedOnGitHub: number[] = [];
  openedTokenPages: TokenPage[] = [];
  /** What was asked for in the widget: a list, or null for PRFlow as it was. */
  openedFromWidget: (WidgetView | null)[] = [];
  widgetClosings = 0;
  widgetDrags = 0;
  /** Makes the next call that changes something fail with this error. */
  failNextWith: AppError | null = null;

  private listeners: ((status: SyncStatus) => void)[] = [];
  private viewListeners: ((view: WidgetView) => void)[] = [];
  private readonly deselected = new Set<number>();

  async connection() {
    return this.account;
  }
  async connect(token: string) {
    this.throwIfAsked();
    if (token.trim() === 'wrong') {
      throw { kind: 'unauthorized', message: 'GitHub did not accept this token.', retryAt: null } satisfies AppError;
    }
    return (this.account = {
      isConnected: true,
      login: 'mona',
      name: 'Mona Lisa',
      tokenKind: token.startsWith('github_pat_') ? 'fine_grained' : 'classic',
      isTokenRejected: false,
    });
  }
  async disconnect() {
    return (this.account = DISCONNECTED);
  }
  async openTokenPage(page: TokenPage) {
    this.openedTokenPages.push(page);
  }

  async accessibleRepositories() {
    this.throwIfAsked();
    return structuredClone({ repositories: this.accessible, organizationsLeftOut: this.organizationsLeftOut });
  }
  async monitoredRepositories() {
    return structuredClone(this.monitored);
  }
  async setRepositoriesMonitored(repositories: RepositorySelection[], monitored: boolean) {
    this.throwIfAsked();
    const ids = repositories.map((r) => r.id);
    ids.forEach((id) => (monitored ? this.deselected.delete(id) : this.deselected.add(id)));
    this.monitored = this.monitored.filter((r) => !ids.includes(r.id));
    if (monitored) {
      const added = repositories.map((r) => ({
        id: r.id,
        owner: r.owner,
        name: r.name,
        isPrivate: r.isPrivate,
        openPullRequests: this.prs.filter((pr) => pr.repositoryId === r.id).length,
        hasHistory: false,
        lastSuccessAt: null,
        error: null,
      }));
      this.monitored = [...this.monitored, ...added].sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  async pullRequests() {
    const shown = structuredClone(this.prs.filter((pr) => !this.deselected.has(pr.repositoryId)));
    if (this.account.isConnected) return shown;
    return shown.map((pr) => ({ ...pr, isMine: false, attention: { ...pr.attention, waitingForMe: false } }));
  }
  async avatars() {
    return structuredClone(this.avatarImages);
  }
  async recentActivity() {
    return this.isEverythingDeselected() ? [] : structuredClone(this.activity);
  }
  async history() {
    return this.isEverythingDeselected() ? [] : structuredClone(this.past);
  }
  async openPullRequest(id: number) {
    this.throwIfAsked();
    this.openedOnGitHub.push(id);
  }

  async setPriority(id: number, priority: Priority) {
    this.change(id, { priority });
  }
  async setNotes(id: number, notes: string) {
    this.change(id, { notes });
  }
  async setBlocked(id: number, reason: string | null) {
    this.change(id, { isBlocked: reason !== null, blockReason: reason ?? '' });
  }
  async setFollowUp(id: number, at: string | null) {
    this.change(id, { followUpAt: at });
  }
  async setLabels(id: number, labelIds: number[]) {
    this.change(id, { labelIds });
  }

  async labels() {
    return structuredClone(this.labelList);
  }
  async createLabel(input: LabelInput) {
    this.throwIfAsked();
    const label = { id: Math.max(0, ...this.labelList.map((l) => l.id)) + 1, ...input };
    this.labelList = [...this.labelList, label];
    return label;
  }
  async updateLabel(id: number, input: LabelInput) {
    this.throwIfAsked();
    this.labelList = this.labelList.map((l) => (l.id === id ? { id, ...input } : l));
    return { id, ...input };
  }
  async deleteLabel(id: number) {
    this.throwIfAsked();
    this.labelList = this.labelList.filter((l) => l.id !== id);
    for (const pr of this.prs) {
      pr.local.labelIds = pr.local.labelIds.filter((labelId) => labelId !== id);
    }
  }

  async syncStatus() {
    return this.status;
  }
  async syncNow() {
    this.syncRequests++;
  }
  async onSyncStatus(listener: (status: SyncStatus) => void) {
    this.listeners.push(listener);
  }
  /** Reports a new sync status, as the Rust side does while it works. */
  report(change: Partial<SyncStatus>) {
    this.status = { ...this.status, ...change };
    this.listeners.forEach((listener) => listener(this.status));
  }

  async settings() {
    return this.preferences;
  }
  async updateSettings(settings: Settings) {
    this.throwIfAsked();
    this.preferences = settings;
  }

  async openMainWindow(view: WidgetView | null) {
    this.openedFromWidget.push(view);
  }
  async closeWidget() {
    this.widgetClosings++;
  }
  async dragWidget() {
    this.widgetDrags++;
  }
  async onOpenView(listener: (view: WidgetView) => void) {
    this.viewListeners.push(listener);
  }
  /** Reports a click on a number in the widget, as the Rust side does. */
  openView(view: WidgetView) {
    this.viewListeners.forEach((listener) => listener(view));
  }

  private isEverythingDeselected() {
    return this.monitored.length === 0 && this.deselected.size > 0;
  }

  private change(id: number, change: Partial<LocalData>) {
    this.throwIfAsked();
    this.prs = this.prs.map((pr) => (pr.id === id ? { ...pr, local: { ...pr.local, ...change } } : pr));
  }

  private throwIfAsked() {
    const error = this.failNextWith;
    this.failNextWith = null;
    if (error) throw error;
  }
}
