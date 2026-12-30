import { Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { PullRequest } from '../../core/models';
import { ConnectionStore } from '../../core/stores/connection.store';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { count } from '../../core/text';
import { Avatar } from '../../shared/avatar';
import { FilterBar } from './filter-bar';
import { NO_FILTERS, PrFilters, applyFilters } from './filters';
import { PrOverview } from './overview';
import { PullRequestDetails } from './pull-request-details';
import { PullRequestTable } from './pull-request-table';
import { DEFAULT_SORT, sortPullRequests } from './sorting';
import { findView } from './views';

/** One list across all repositories: either a view, such as "Waiting for me", or everything one person opened. */
@Component({
  selector: 'app-pull-requests-page',
  imports: [Avatar, FilterBar, PullRequestDetails, PullRequestTable, RouterLink],
  templateUrl: './pull-requests.page.html',
  styleUrl: './pull-requests.page.css',
  host: { '(document:keydown)': 'onKey($event)' },
})
export class PullRequestsPage {
  /** From the address: `/prs/:view`, `/people/:login`, and `?pr=` for the open details. */
  readonly view = input<string>();
  readonly login = input<string>();
  readonly pr = input<string>();

  private readonly router = inject(Router);
  private readonly overview = inject(PrOverview);
  private readonly pullRequests = inject(PullRequestStore);
  private readonly connection = inject(ConnectionStore);
  private readonly repositories = inject(RepositoryStore);

  private readonly filterBar = viewChild(FilterBar);
  private readonly table = viewChild(PullRequestTable);
  private readonly details = viewChild(PullRequestDetails);

  private readonly currentView = computed(() => findView(this.view() ?? 'all') ?? findView('all')!);
  /** What the page is about, before filtering. */
  protected readonly scope = computed(() => {
    const login = this.login();
    return login ? this.overview.byAuthor(login) : this.overview.inView(this.currentView().id);
  });

  protected readonly title = computed(() => this.login() ?? this.currentView().title);
  protected readonly description = computed(() =>
    this.login() ? describePerson(this.scope()) : this.currentView().description,
  );

  /** Starts fresh whenever another page is opened. */
  protected readonly filters = linkedSignal<unknown, PrFilters>({
    source: this.title,
    computation: () => NO_FILTERS,
  });
  protected readonly noFilters = NO_FILTERS;
  protected readonly sort = signal(DEFAULT_SORT);
  protected readonly rows = computed(() =>
    sortPullRequests(applyFilters(this.scope(), this.filters(), this.overview.context().now), this.sort()),
  );

  /** Another object for another list, but the same one when a sync only brings new data for it. */
  protected readonly list = computed(() => ({ title: this.title(), filters: this.filters(), sort: this.sort() }));

  /** Looked up in all pull requests, so editing one does not close it when it leaves the view. */
  protected readonly selected = computed(() => {
    const pr = this.pullRequests.find(Number(this.pr()));
    return pr ? [pr] : [];
  });
  protected readonly selectedId = computed(() => this.selected()[0]?.id ?? null);
  protected readonly takesFocus = signal(false);

  /** Why the page has nothing to show, and what would help. */
  protected readonly emptiness = computed<{ title: string; text: string; link?: string; clear?: boolean }>(() => {
    const login = this.login();
    if (this.scope().length) {
      return { title: 'No match', text: 'None of the pull requests here fit the search and filters.', clear: true };
    }
    if (!this.repositories.monitored().length) {
      return this.connection.connection().isConnected
        ? {
            title: 'No repositories yet',
            text: 'PRFlow follows the repositories you choose.',
            link: 'Choose repositories',
          }
        : {
            title: 'Not connected to GitHub',
            text: 'Connect your account to see pull requests here.',
            link: 'Connect GitHub',
          };
    }
    return (
      this.overview.unknown() ?? {
        title: 'Nothing here',
        text: login ? `${login} has no open pull requests in the repositories you monitor.` : this.currentView().empty,
      }
    );
  });

  protected choose({ id, byKeyboard }: { id: number; byKeyboard: boolean }) {
    if (byKeyboard && id === this.selectedId()) {
      this.details()?.focus();
      return;
    }
    this.takesFocus.set(byKeyboard);
    void this.show(id);
  }

  protected async close() {
    const id = this.selectedId();
    await this.show(null);
    if (id !== null) this.table()?.focusRow(id);
  }

  protected openOnGitHub(id: number) {
    void this.pullRequests.openOnGitHub(id);
  }

  protected onKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector('[popover]:popover-open')) return; // an open menu has its own keys

    const target = event.target instanceof Element ? event.target : document.body;
    const isTyping = target.matches('input:not([type="checkbox"], [type="radio"]), textarea, select');
    const isInList = target === document.body || !!this.table()?.contains(target);

    if (event.key === 'Escape') {
      this.onEscape(target as HTMLElement, isTyping);
    } else if (isTyping) {
      return;
    } else if (event.key === '/') {
      event.preventDefault();
      this.filterBar()?.focusSearch();
    } else if (event.key === 'o' && (isInList || this.details()?.contains(target))) {
      const id = this.table()?.focusedId() ?? this.selectedId();
      if (id !== null) this.openOnGitHub(id);
    } else if (isInList && ['ArrowDown', 'j'].includes(event.key)) {
      event.preventDefault();
      this.move(1);
    } else if (isInList && ['ArrowUp', 'k'].includes(event.key)) {
      event.preventDefault();
      this.move(-1);
    }
  }

  /** Step by step: first out of a text field, then out of the details. */
  private onEscape(target: HTMLElement, isTyping: boolean) {
    if (isTyping && this.details()?.contains(target)) {
      this.details()!.focus();
    } else if (isTyping) {
      if (!(target as HTMLInputElement).value) target.blur(); // the browser clears a search first
    } else if (this.selectedId() !== null) {
      void this.close();
    }
  }

  private move(step: 1 | -1) {
    const rows = this.rows();
    if (!rows.length) return;
    const current = rows.findIndex((pr) => pr.id === (this.table()?.focusedId() ?? this.selectedId()));
    const next = current < 0 ? 0 : Math.min(Math.max(current + step, 0), rows.length - 1);
    this.table()?.focusRow(rows[next].id);
    if (this.selectedId() !== null && this.selectedId() !== rows[next].id) {
      this.takesFocus.set(false);
      void this.show(rows[next].id);
    }
  }

  private show(id: number | null): Promise<boolean> {
    return this.router.navigate([], { queryParams: { pr: id }, replaceUrl: true });
  }
}

/** Such as "7 open pull requests in 3 repositories. 3 wait for a review." */
function describePerson(prs: readonly PullRequest[]): string {
  if (!prs.length) return '';
  const repositories = new Set(prs.map((pr) => pr.repositoryId)).size;
  const waiting = prs.filter((pr) => pr.attention.waitingForReview).length;
  const answering = prs.filter((pr) => pr.attention.waitingForAuthor).length;
  const drafts = prs.filter((pr) => pr.isDraft).length;
  return [
    `${count(prs.length, 'open pull request')} in ${count(repositories, 'repository', 'repositories')}`,
    waiting && `${waiting} waiting for a review`,
    answering && `${answering} waiting for the author`,
    drafts && count(drafts, 'draft'),
  ]
    .filter(Boolean)
    .join(' · ');
}
