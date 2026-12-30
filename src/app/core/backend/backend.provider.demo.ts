import { Provider } from '@angular/core';

import {
  AccessibleRepository,
  Activity,
  ActivityKind,
  AvatarImage,
  DISCONNECTED,
  LocalData,
  PastPullRequest,
  PullRequest,
  ReviewStatus,
  Reviewer,
  ReviewerState,
} from '../models';
import { Backend } from './backend';
import { FakeBackend } from './fake-backend';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

const ACCESSIBLE = [
  'northwind/storefront',
  'northwind/checkout-api',
  'northwind/design-system',
  'northwind/warehouse-sync',
  'northwind/mobile',
  'tidepool/infra',
  'tidepool/data-pipeline',
  'mona/dotfiles',
  ...['accounts', 'billing', 'catalog', 'delivery', 'gift-cards', 'invoices', 'loyalty', 'returns', 'search', 'taxes']
    .flatMap((name) => [`${name}-api`, `${name}-web`, `${name.toUpperCase()}-PORTAL-FRONTEND`])
    .map((name) => `northwind/${name}`),
  ...['alerts', 'customer-relationship-management-frontend', 'reports'].map((name) => `tidepool/${name}`),
  ...['hello-world', 'notes', 'recipes', 'thesis'].map((name) => `mona/${name}`),
  ...['charts', 'docs', 'lighthouse', 'moorings', 'tides'].map((name) => `harbor-labs/${name}`),
].map((full, index): AccessibleRepository => {
  const [owner, name] = full.split('/');
  return { id: index + 1, owner, name, isPrivate: owner !== 'mona', isArchived: name === 'thesis' };
});

/** The ones that are followed. */
const REPOSITORIES = ACCESSIBLE.slice(0, 8);

const reviewers = (...list: [string, ReviewerState][]): Reviewer[] =>
  list.map(([login, state], index) => ({
    login,
    state,
    kind: login.includes('/') ? 'team' : 'user',
    isBot: false,
    reviewedAt: state === 'requested' ? null : ago(5 + index * 9),
  }));

/** A drawing of someone, as an address that contains the picture. */
const portrait = (wall: string, shirt: string, skin: string, hair: string, hasLongHair: boolean) =>
  'data:image/svg+xml,' +
  encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
      <rect width="40" height="40" fill="${wall}" />
      ${hasLongHair ? `<path d="M9 33V18a11 11 0 0 1 22 0v15z" fill="${hair}" />` : ''}
      <rect x="16" y="22" width="8" height="12" fill="${skin}" />
      <path d="M4 40a16 11 0 0 1 32 0z" fill="${shirt}" />
      <circle cx="20" cy="18" r="8.5" fill="${skin}" />
      <path d="M10.5 19a9.5 10.5 0 0 1 19 0c-4-1-7-3-8.5-6-2 3-6 5-10.5 6z" fill="${hair}" />
    </svg>`);

/** Everyone else has no picture on GitHub. */
const PICTURES: AvatarImage[] = [
  { login: 'priya-nair', image: portrait('#f3c969', '#8a4f9e', '#b9774a', '#2a1c1a', true) },
  { login: 'mona', image: portrait('#9ec9e8', '#d95f59', '#f0c9a4', '#7b4424', true) },
  { login: 'tomasz', image: portrait('#b7d8b0', '#33557a', '#f3cfb3', '#b98a45', false) },
  { login: 'ingrid', image: portrait('#e6b4c0', '#3f7d6b', '#f6d9c2', '#e0b458', true) },
  { login: 'ada', image: portrait('#c9c3ea', '#e08a3c', '#7a4a2f', '#17120f', false) },
];

/** What the made-up repositories use on GitHub, with its colours. */
const LABELS = {
  backend: '5319e7',
  'breaking change': 'b60205',
  bug: 'd73a4a',
  dependencies: '0366d6',
  enhancement: 'a2eeef',
  'needs QA': 'fbca04',
  'size/L': 'ededed',
};

interface Sketch {
  title: string;
  author: string;
  repository: number;
  opened: number;
  active: number;
  review?: ReviewStatus;
  reviewers?: Reviewer[];
  isDraft?: boolean;
  branch: string;
  labels?: (keyof typeof LABELS)[];
  local?: Partial<LocalData>;
}

const SKETCHES: Sketch[] = [
  {
    title: 'Retry payment capture when the provider times out',
    author: 'priya-nair',
    repository: 2,
    opened: 53,
    active: 3,
    reviewers: reviewers(['mona', 'requested'], ['tomasz', 'requested']),
    branch: 'fix/capture-timeout',
    labels: ['backend', 'bug'],
    local: { priority: 'critical', labelIds: [3, 5], notes: 'Blocks the holiday release. Check the idempotency key.' },
  },
  {
    title: 'Move cart totals to the server',
    author: 'mona',
    repository: 1,
    opened: 126,
    active: 20,
    review: 'changes_requested',
    reviewers: reviewers(['priya-nair', 'changes_requested'], ['joao', 'approved']),
    branch: 'cart-totals',
    labels: ['backend', 'enhancement', 'needs QA', 'size/L'],
    local: { priority: 'high', labelIds: [1], followUpAt: ago(4) },
  },
  {
    title: 'Add keyboard support to the date picker',
    author: 'priya-nair',
    repository: 3,
    opened: 30,
    active: 6,
    review: 'approved',
    reviewers: reviewers(['ingrid', 'approved'], ['northwind/design', 'requested']),
    branch: 'date-picker-keys',
    labels: ['enhancement', 'needs QA'],
    local: { priority: 'medium', labelIds: [2] },
  },
  {
    title: 'Import stock levels in batches so that a slow warehouse no longer holds up the others',
    author: 'priya-nair',
    repository: 4,
    opened: 412,
    active: 290,
    reviewers: reviewers(['tomasz', 'requested']),
    branch: 'batch-stock-import',
    local: { isBlocked: true, blockReason: 'Waits for the new warehouse credentials', labelIds: [1, 4] },
  },
  {
    title: 'Upgrade to Postgres 18',
    author: 'tomasz',
    repository: 6,
    opened: 220,
    active: 26,
    review: 'commented',
    reviewers: reviewers(['joao', 'commented']),
    branch: 'postgres-18',
    labels: ['breaking change', 'dependencies'],
    local: { priority: 'high', labelIds: [5] },
  },
  {
    title: 'Show delivery estimates on the product page',
    author: 'joao',
    repository: 1,
    opened: 18,
    active: 2,
    reviewers: reviewers(['mona', 'requested']),
    branch: 'delivery-estimates',
  },
  {
    title: 'Drop support for Android 9',
    author: 'lena-b',
    repository: 5,
    opened: 9,
    active: 1,
    reviewers: [],
    branch: 'drop-android-9',
    labels: ['breaking change'],
  },
  {
    title: 'Fix crash when the camera permission is denied',
    author: 'lena-b',
    repository: 5,
    opened: 77,
    active: 31,
    review: 'approved',
    reviewers: reviewers(['joao', 'approved'], ['mona', 'approved']),
    branch: 'camera-permission',
    labels: ['bug'],
    local: { priority: 'medium', labelIds: [3] },
  },
  {
    title: 'Draft: new onboarding flow',
    author: 'ingrid',
    repository: 5,
    opened: 160,
    active: 44,
    isDraft: true,
    branch: 'onboarding',
  },
  {
    title: 'Tokens for the dark theme',
    author: 'ingrid',
    repository: 3,
    opened: 260,
    active: 200,
    review: 'commented',
    reviewers: reviewers(['mona', 'requested'], ['lena-b', 'commented']),
    branch: 'dark-tokens',
    local: { labelIds: [2] },
  },
  {
    title: 'Replace nightly job with change events',
    author: 'tomasz',
    repository: 7,
    opened: 340,
    active: 180,
    review: 'changes_requested',
    reviewers: reviewers(['ada', 'changes_requested']),
    branch: 'change-events',
  },
  {
    title: 'Alert when a queue stops moving',
    author: 'ada',
    repository: 6,
    opened: 14,
    active: 4,
    reviewers: reviewers(
      ['tomasz', 'requested'],
      ['joao', 'requested'],
      ['mona', 'requested'],
      ['ingrid', 'requested'],
    ),
    branch: 'queue-alerts',
  },
  {
    title: 'Bump the base image',
    author: 'dependabot[bot]',
    repository: 2,
    opened: 60,
    active: 60,
    branch: 'dependabot/docker/base',
    labels: ['dependencies'],
  },
  {
    title: 'Bump typescript from 6.0.1 to 6.0.2',
    author: 'dependabot[bot]',
    repository: 1,
    opened: 35,
    active: 35,
    branch: 'dependabot/npm/typescript',
    labels: ['dependencies'],
  },
  {
    title: 'Clean up unused feature flags',
    author: 'mona',
    repository: 2,
    opened: 40,
    active: 12,
    reviewers: reviewers(['priya-nair', 'requested']),
    branch: 'remove-flags',
  },
  {
    title: 'Script to set up a new laptop',
    author: 'mona',
    repository: 8,
    opened: 700,
    active: 400,
    isDraft: true,
    branch: 'laptop',
  },
];

const PULL_REQUESTS = SKETCHES.map((sketch, index): PullRequest => {
  const repository = REPOSITORIES[sketch.repository - 1];
  const full = `${repository.owner}/${repository.name}`;
  const { isDraft = false, review = 'pending', author } = sketch;
  const asked = sketch.reviewers ?? [];
  const isMine = author === 'mona';
  const isStillAsked = asked.some((r) => r.state === 'requested');
  const waitingForAuthor = !isDraft && (review === 'changes_requested' || (review === 'commented' && !isStillAsked));
  const number = 1480 - index * 37;
  return {
    id: index + 1,
    number,
    title: sketch.title,
    url: `https://github.com/${full}/pull/${number}`,
    repositoryId: repository.id,
    repository: full,
    author,
    isMine,
    isDraft,
    createdAt: ago(sketch.opened),
    updatedAt: ago(sketch.active),
    headBranch: sketch.branch,
    baseBranch: 'main',
    labels: (sketch.labels ?? []).map((name) => ({ name, color: LABELS[name] })),
    reviewStatus: review,
    reviewers: asked,
    attention: {
      waitingForReview: !isDraft && (review === 'pending' || (review === 'commented' && isStillAsked)),
      waitingForAuthor,
      waitingForMe:
        !isDraft && (asked.some((r) => r.login === 'mona' && r.state === 'requested') || (isMine && waitingForAuthor)),
    },
    local: {
      priority: 'none',
      isBlocked: false,
      blockReason: '',
      notes: '',
      followUpAt: null,
      labelIds: [],
      ...sketch.local,
    },
  };
});

/** Week by week, the oldest first: how many were merged, how many closed, and in how many days. */
const LAST_WEEKS = [
  [3, 0, 4.5],
  [5, 1, 3.8],
  [4, 0, 5.2],
  [6, 0, 4.1],
  [8, 2, 3.4],
  [5, 0, 2.9],
  [7, 1, 3.6],
  [2, 0, 6.4],
  [6, 1, 4.4],
  [9, 0, 2.6],
  [7, 1, 3.1],
  [5, 0, 2.3],
];

const PAST: PastPullRequest[] = [
  ...LAST_WEEKS.flatMap(([merged, closed, days], week) =>
    Array.from({ length: merged + closed }, (_, index): PastPullRequest => {
      const ended = 168 * (LAST_WEEKS.length - 1 - week) + 20 + (index * 130) / (merged + closed);
      const length = days * 24 * (0.6 + ((index * 5) % 9) / 10);
      const firstReviewAt = ago(ended + length - Math.min(length / 2, 4 + index * 6));
      return {
        state: index < merged ? 'merged' : 'closed',
        createdAt: ago(ended + length),
        closedAt: ago(ended),
        firstReviewAt,
      };
    }),
  ),
  ...PULL_REQUESTS.map(({ createdAt }): PastPullRequest => {
    return { state: 'open', createdAt, closedAt: null, firstReviewAt: null };
  }),
];

/** With a title it is about another pull request of the same repository, one that is closed by now. */
const event = (kind: ActivityKind, actor: string | null, hours: number, id: number, title?: string): Activity => {
  const pr = PULL_REQUESTS[id - 1];
  return {
    kind,
    actor,
    at: ago(hours),
    pullRequestId: title ? 100 + id : id,
    number: title ? pr.number - 5 : pr.number,
    title: title ?? pr.title,
    repository: pr.repository,
  };
};

/**
 * Made-up data and a pretend sync. Add `?first-run` to the address to start
 * without an account, or `?many` for a thousand pull requests.
 */
class DemoBackend extends FakeBackend {
  constructor() {
    super();
    this.accessible = ACCESSIBLE;
    this.avatarImages = PICTURES;
    this.labelList = [
      { id: 1, name: 'Backend', color: 'blue' },
      { id: 2, name: 'Frontend', color: 'purple' },
      { id: 3, name: 'Bug Fix', color: 'red' },
      { id: 4, name: 'Needs Follow-up', color: 'orange' },
      { id: 5, name: 'Production', color: 'green' },
    ];
    if (location.search.includes('first-run')) {
      this.account = DISCONNECTED;
      return;
    }
    this.prs = location.search.includes('many')
      ? Array.from({ length: 1000 }, (_, i) => ({
          ...PULL_REQUESTS[i % PULL_REQUESTS.length],
          id: i + 1,
          number: i + 1,
        }))
      : PULL_REQUESTS;
    this.monitored = REPOSITORIES.map((repository) => ({
      ...repository,
      openPullRequests: PULL_REQUESTS.filter((pr) => pr.repositoryId === repository.id).length,
      hasHistory: true,
      lastSuccessAt: ago(0.05),
      error: null,
    }));
    this.status = {
      ...this.status,
      lastSuccessAt: ago(0.05),
      nextSyncAt: ago(-0.12),
      rateLimit: { limit: 5000, remaining: 4870, resetAt: ago(-0.6) },
    };
    this.past = PAST;
    this.activity = [
      event('opened', 'lena-b', 9, 7),
      event('approved', 'ingrid', 6, 3),
      event('changes_requested', 'priya-nair', 20, 2),
      event('merged', null, 22, 1, 'Cache exchange rates for an hour'),
      event('commented', 'joao', 26, 5),
      event('approved', 'mona', 31, 8),
      event('closed', null, 50, 4, 'Try a different CSV parser'),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }

  override async syncNow() {
    await super.syncNow();
    const repositories = this.monitored;
    this.report({ isRunning: true, done: 0, total: repositories.length, error: null });
    repositories.forEach(({ owner, name }, index) => {
      setTimeout(() => this.report({ done: index, currentRepository: `${owner}/${name}` }), index * 400);
    });
    setTimeout(() => {
      this.prs = this.prs.length ? this.prs : PULL_REQUESTS;
      this.monitored = this.monitored.map((repository) => ({ ...repository, lastSuccessAt: ago(0) }));
      this.report({ isRunning: false, done: repositories.length, currentRepository: null, lastSuccessAt: ago(0) });
    }, repositories.length * 400);
  }
}

export const BACKEND: Provider = { provide: Backend, useClass: DemoBackend };
