/** Shapes the Rust side sends over IPC. GitHub's own JSON never reaches the window. */

export type Priority = 'critical' | 'high' | 'medium' | 'low' | 'none';
export type ReviewStatus = 'pending' | 'commented' | 'changes_requested' | 'approved';
export type ReviewerState = 'requested' | 'approved' | 'changes_requested' | 'commented' | 'dismissed';
/** Neighbours are easy to tell apart, because new labels take the colours in this order. */
export const LABEL_COLORS = ['blue', 'orange', 'green', 'purple', 'yellow', 'teal', 'red', 'gray', 'pink'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];
export type Theme = 'system' | 'light' | 'dark';

/** The lists whose length the widget shows. */
export type WidgetView = 'my-turn' | 'all' | 'review';

export interface Reviewer {
  login: string;
  kind: 'user' | 'team';
  isBot: boolean;
  state: ReviewerState;
  reviewedAt: string | null;
}

/** What someone looks like on GitHub. */
export interface AvatarImage {
  login: string;
  /** The picture itself, as a data URL. */
  image: string;
}

/** Whose turn it is. All false for drafts. */
export interface Attention {
  waitingForReview: boolean;
  waitingForAuthor: boolean;
  waitingForMe: boolean;
}

/** A label as it is on GitHub. PRFlow only reads these. */
export interface GitHubLabel {
  name: string;
  /** Six hexadecimal digits, such as "d73a4a". */
  color: string;
}

/** What the user added. It stays on this PC and is never sent to GitHub. */
export interface LocalData {
  priority: Priority;
  isBlocked: boolean;
  blockReason: string;
  notes: string;
  followUpAt: string | null;
  labelIds: number[];
}

export interface PullRequest {
  id: number;
  number: number;
  title: string;
  url: string;
  repositoryId: number;
  /** Such as "acme/api". */
  repository: string;
  /** Null once the author has deleted their GitHub account. */
  author: string | null;
  isMine: boolean;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  headBranch: string;
  baseBranch: string;
  /** Sorted by name. The user's own labels are in `local`. */
  labels: GitHubLabel[];
  reviewStatus: ReviewStatus;
  reviewers: Reviewer[];
  attention: Attention;
  local: LocalData;
}

/** One of the user's own labels. */
export interface Label {
  id: number;
  name: string;
  color: LabelColor;
}

export type LabelInput = Omit<Label, 'id'>;

export type ActivityKind = 'opened' | 'merged' | 'closed' | 'approved' | 'changes_requested' | 'commented';

export interface Activity {
  kind: ActivityKind;
  at: string;
  /** Null when GitHub's list does not say who did it, or the account is gone. */
  actor: string | null;
  pullRequestId: number;
  number: number;
  title: string;
  repository: string;
}

/** One that is open, or was at some time during the last twelve weeks. */
export interface PastPullRequest {
  state: 'open' | 'merged' | 'closed';
  createdAt: string;
  /** When it was merged, or closed without that. */
  closedAt: string | null;
  /**
   * When someone else looked at it for the first time. Null for drafts, for those nobody has
   * looked at, and for those that were closed before the last two weeks.
   */
  firstReviewAt: string | null;
}

/** A fine-grained token covers one owner. A classic one covers all that the account can see. */
export type TokenKind = 'fine_grained' | 'classic';

/** GitHub's pages about tokens: the two forms for a new one, and the list of classic ones. */
export type TokenPage = 'new_fine_grained' | 'new_classic' | 'classic_tokens';

export interface Connection {
  isConnected: boolean;
  login: string | null;
  name: string | null;
  tokenKind: TokenKind | null;
  isTokenRejected: boolean;
}

export const DISCONNECTED: Connection = {
  isConnected: false,
  login: null,
  name: null,
  tokenKind: null,
  isTokenRejected: false,
};

export interface RepositorySelection {
  id: number;
  owner: string;
  name: string;
  isPrivate: boolean;
}

export interface AccessibleRepository extends RepositorySelection {
  isArchived: boolean;
}

export interface AccessibleRepositories {
  repositories: AccessibleRepository[];
  /** Organizations with single sign-on that the token is not authorized for. */
  organizationsLeftOut: number;
}

export interface MonitoredRepository extends RepositorySelection {
  openPullRequests: number;
  /** Whether the pull requests that ended during the last twelve weeks have been read. */
  hasHistory: boolean;
  lastSuccessAt: string | null;
  error: AppError | null;
}

export type ErrorKind =
  | 'not_connected'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'offline'
  | 'github_unavailable'
  | 'validation'
  | 'storage'
  | 'internal';

export interface AppError {
  kind: ErrorKind;
  message: string;
  retryAt: string | null;
}

export interface SyncStatus {
  isRunning: boolean;
  done: number;
  total: number;
  currentRepository: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  error: AppError | null;
  rateLimit: { limit: number; remaining: number; resetAt: string } | null;
}

export interface Settings {
  /** 0 turns periodic synchronization off. */
  syncIntervalMinutes: number;
  staleAfterDays: number;
  theme: Theme;
  /** Whether a small window with the numbers appears while PRFlow is minimized or behind another window. */
  showWidget: boolean;
  /** Whether a notification and a flash in the taskbar tell about pull requests that others open. */
  announceNew: boolean;
}
