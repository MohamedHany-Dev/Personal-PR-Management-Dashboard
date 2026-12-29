import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Clock } from '../core/clock';
import { ConnectionStore } from '../core/stores/connection.store';
import { RepositoryStore } from '../core/stores/repositories.store';
import { SyncStore } from '../core/stores/sync.store';
import { count } from '../core/text';
import { formatDateTime, formatRelative } from '../core/time';
import { Icon } from '../shared/icon';

/** How fresh the data is, always in sight. A failed sync never hides when it last worked. */
@Component({
  selector: 'app-sync-panel',
  imports: [Icon, RouterLink],
  template: `
    <section aria-label="Synchronization">
      @if (status().isRunning) {
        <p>
          <b>{{ status().done }} of {{ status().total }}</b
          >&ngsp;
          <span class="repository">{{ status().currentRepository }}</span>
        </p>
        <progress aria-label="Repositories synchronized" [value]="status().done" [max]="status().total || 1"></progress>
      } @else {
        @if (!connection().isConnected) {
          <p><b>Not connected</b>&ngsp;<a routerLink="/settings">Connect GitHub</a></p>
        } @else if (connection().isTokenRejected) {
          <p class="problem" role="status">
            <app-icon name="warning" />
            <span>GitHub no longer accepts your token. <a routerLink="/settings">Replace token</a></span>
          </p>
        } @else if (status().error; as error) {
          <p class="problem" role="status">
            <app-icon name="warning" /><span>{{ error.message }}</span>
          </p>
        } @else if (failed()) {
          <p class="problem">
            <app-icon name="warning" />
            <a routerLink="/settings">{{ repositories(failed()) }} could not be synced</a>
          </p>
        }
        @if (status().lastSuccessAt; as at) {
          <p class="when" [title]="formatDateTime(at)">Updated {{ formatRelative(at, now()) }}</p>
        } @else if (connection().isConnected) {
          <p class="when">Not synced yet</p>
        }
      }
      @if (connection().isConnected) {
        <button type="button" class="button" [disabled]="status().isRunning" (click)="sync.syncNow()">
          <app-icon name="sync" [class.turning]="status().isRunning" />
          {{ status().isRunning ? 'Syncing…' : 'Sync now' }}
        </button>
      }
    </section>
  `,
  styles: `
    section {
      position: relative;
      display: grid;
      gap: 6px;
      padding: 10px 12px;
      font-size: 0.75rem;
    }
    p {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    b {
      font-weight: 600;
    }
    .repository,
    .when {
      color: var(--ink-soft);
    }
    .problem {
      display: flex;
      gap: 6px;
    }
    .problem app-icon {
      margin-top: 1px;
      color: var(--pending);
      --icon-size: 14px;
    }
    .problem span {
      min-width: 0;
    }
    /* On the edge of the panel, so nothing moves when a sync starts. */
    progress {
      position: absolute;
      inset: -2px 0 auto;
      width: 100%;
      height: 3px;
      border: 0;
      background: var(--line);
      appearance: none;
    }
    progress::-webkit-progress-bar {
      background: var(--line);
    }
    progress::-webkit-progress-value {
      background: var(--focus);
    }
    .button {
      background: none;
      --icon-size: 14px;
    }
    .turning {
      animation: turn 1.4s linear infinite;
    }
    @keyframes turn {
      to {
        transform: rotate(360deg);
      }
    }
  `,
})
export class SyncPanel {
  protected readonly sync = inject(SyncStore);
  protected readonly status = this.sync.status;
  protected readonly connection = inject(ConnectionStore).connection;
  protected readonly now = inject(Clock).now;
  protected readonly formatRelative = formatRelative;
  protected readonly formatDateTime = formatDateTime;

  private readonly repositoryStore = inject(RepositoryStore);
  protected readonly failed = computed(() => this.repositoryStore.monitored().filter((r) => r.error).length);

  protected repositories(amount: number): string {
    return count(amount, 'repository', 'repositories');
  }
}
