import { Component, computed, inject } from '@angular/core';

import { Backend } from '../core/backend/backend';
import { WidgetView } from '../core/models';
import { ConnectionStore } from '../core/stores/connection.store';
import { RepositoryStore } from '../core/stores/repositories.store';
import { SyncStore } from '../core/stores/sync.store';
import { count } from '../core/text';
import { PrOverview } from '../features/pull-requests/overview';
import { Icon, IconName } from '../shared/icon';

const NUMBERS: { view: WidgetView; name: string; icon: IconName }[] = [
  { view: 'my-turn', name: 'for you', icon: 'inbox' },
  { view: 'all', name: 'open', icon: 'pull' },
  { view: 'review', name: 'to review', icon: 'review' },
];

/** More pixels than a hand trembles during a click. */
const PULL = 4;

/** The small window that stays in sight while PRFlow itself is not. Each number leads to its list. */
@Component({
  selector: 'app-root',
  imports: [Icon],
  templateUrl: './widget.html',
  styleUrl: './widget.css',
  host: {
    '(mousedown)': 'hold($event)',
    '(mousemove)': 'pull($event)',
    '(contextmenu)': '$event.preventDefault()',
  },
})
export class Widget {
  protected readonly backend = inject(Backend);
  private readonly overview = inject(PrOverview);
  private readonly connection = inject(ConnectionStore).connection;
  private readonly repositories = inject(RepositoryStore).monitored;
  private readonly status = inject(SyncStore).status;

  protected readonly unknown = this.overview.unknown;
  protected readonly numbers = computed(() =>
    NUMBERS.map((number) => ({ ...number, amount: this.overview.inView(number.view).length })),
  );

  /** Why the numbers may be old. There is room for one sentence. */
  protected readonly problem = computed(() => {
    const { isConnected, isTokenRejected } = this.connection();
    if (!isConnected) return 'Not connected to GitHub.';
    if (isTokenRejected) return 'GitHub no longer accepts your token.';
    const { error } = this.status();
    if (error) return error.message.split(/(?<=\.) /)[0];
    const failed = this.repositories().filter(({ error }) => error).length;
    return failed ? `${count(failed, 'repository', 'repositories')} could not be synced.` : null;
  });

  private heldAt: { x: number; y: number } | null = null;

  protected hold({ button, screenX, screenY }: MouseEvent) {
    this.heldAt = button === 0 ? { x: screenX, y: screenY } : null;
  }

  /** Works everywhere, also on a number. Windows takes over the mouse then, so that number is not clicked. */
  protected pull({ buttons, screenX, screenY }: MouseEvent) {
    if (!buttons) this.heldAt = null;
    if (!this.heldAt || Math.hypot(screenX - this.heldAt.x, screenY - this.heldAt.y) < PULL) return;
    this.heldAt = null;
    void this.backend.dragWidget();
  }
}
