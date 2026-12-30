import {
  AccessibleRepositories,
  Activity,
  AppError,
  AvatarImage,
  Connection,
  Label,
  LabelInput,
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

/** Everything the window can ask the Rust side to do. Rejected promises carry an AppError. */
export abstract class Backend {
  abstract connection(): Promise<Connection>;
  /** The only time the token is handed over. Nothing ever returns it. */
  abstract connect(token: string): Promise<Connection>;
  abstract disconnect(): Promise<Connection>;
  abstract openTokenPage(page: TokenPage): Promise<void>;

  abstract accessibleRepositories(): Promise<AccessibleRepositories>;
  abstract monitoredRepositories(): Promise<MonitoredRepository[]>;
  abstract setRepositoriesMonitored(repositories: RepositorySelection[], monitored: boolean): Promise<void>;

  abstract pullRequests(): Promise<PullRequest[]>;
  /** The pictures of the people on them. Whoever has none on GitHub is left out. */
  abstract avatars(): Promise<AvatarImage[]>;
  abstract recentActivity(): Promise<Activity[]>;
  /** What is open, and what was merged or closed during the last twelve weeks. */
  abstract history(): Promise<PastPullRequest[]>;
  /** Opens the pull request on GitHub, in the default browser. */
  abstract openPullRequest(id: number): Promise<void>;

  abstract setPriority(id: number, priority: Priority): Promise<void>;
  abstract setNotes(id: number, notes: string): Promise<void>;
  /** A null reason clears the blocked status. */
  abstract setBlocked(id: number, reason: string | null): Promise<void>;
  abstract setFollowUp(id: number, at: string | null): Promise<void>;
  abstract setLabels(id: number, labelIds: number[]): Promise<void>;

  abstract labels(): Promise<Label[]>;
  abstract createLabel(input: LabelInput): Promise<Label>;
  abstract updateLabel(id: number, input: LabelInput): Promise<Label>;
  abstract deleteLabel(id: number): Promise<void>;

  abstract syncStatus(): Promise<SyncStatus>;
  abstract syncNow(): Promise<void>;
  /** Calls back on every change, for as long as the app runs. */
  abstract onSyncStatus(listener: (status: SyncStatus) => void): Promise<void>;

  abstract settings(): Promise<Settings>;
  abstract updateSettings(settings: Settings): Promise<void>;

  /** From the widget back to PRFlow: to one of its lists, or null for the page it was on. */
  abstract openMainWindow(view: WidgetView | null): Promise<void>;
  abstract closeWidget(): Promise<void>;
  /** From here on the widget follows the mouse, until its button is released. */
  abstract dragWidget(): Promise<void>;
  /** Calls back when a number in the widget was clicked, for as long as the app runs. */
  abstract onOpenView(listener: (view: WidgetView) => void): Promise<void>;
}

/** Rust sends AppError objects. Anything else is a bug, and still needs a message. */
export function toAppError(error: unknown): AppError {
  if (typeof error === 'object' && error !== null && 'kind' in error && 'message' in error) {
    return error as AppError;
  }
  return { kind: 'internal', message: `Something unexpected went wrong (${String(error)}).`, retryAt: null };
}
