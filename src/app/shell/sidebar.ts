import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { PrOverview } from '../features/pull-requests/overview';
import { ViewId, findView } from '../features/pull-requests/views';
import { Avatar } from '../shared/avatar';
import { Icon, IconName } from '../shared/icon';
import { SyncPanel } from './sync-panel';

/** More people than this are shown on request, or found by typing. */
const SHORT = 6;

const MAIN: readonly [ViewId, IconName][] = [
  ['all', 'pull'],
  ['my-turn', 'inbox'],
  ['mine', 'user'],
  ['team', 'users'],
];

const BY_STATUS: readonly [ViewId, IconName][] = [
  ['review', 'pending'],
  ['author', 'pencil'],
  ['changes', 'changes'],
  ['approved', 'approved'],
  ['drafts', 'draft'],
  ['stale', 'stale'],
  ['blocked', 'blocked'],
];

@Component({
  selector: 'app-sidebar',
  imports: [Avatar, Icon, RouterLink, RouterLinkActive, SyncPanel],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
})
export class Sidebar {
  private readonly overview = inject(PrOverview);

  protected readonly main = MAIN.map(toLink);
  protected readonly byStatus = BY_STATUS.map(toLink);

  protected readonly people = this.overview.people;
  protected readonly isLong = computed(() => this.people().length > SHORT);
  protected readonly query = signal('');
  protected readonly showsAll = signal(false);
  protected readonly shownPeople = computed(() => {
    const query = this.query().trim().toLowerCase();
    if (query) return this.people().filter((person) => person.login.toLowerCase().includes(query));
    return this.showsAll() ? this.people() : this.people().slice(0, SHORT);
  });

  protected countIn(id: ViewId): number {
    return this.overview.inView(id).length;
  }
}

function toLink([id, icon]: readonly [ViewId, IconName]) {
  return { id, icon, title: findView(id)!.title };
}
