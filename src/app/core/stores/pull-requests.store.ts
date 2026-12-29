import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { LocalData, Priority, PullRequest } from '../models';
import { oneAtATime } from '../one-at-a-time';
import { NoticeStore } from './notice.store';

/** Every open pull request of every monitored repository, in one list. */
@Injectable({ providedIn: 'root' })
export class PullRequestStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);

  private readonly list = signal<PullRequest[]>([]);
  private readonly loaded = signal(false);
  readonly items = this.list.asReadonly();
  readonly isLoaded = this.loaded.asReadonly();

  private pendingSaves = 0;
  /** Goes up with every edit, so an answer that was read before the edit is recognised as old. */
  private edits = 0;
  private isOutdated = false;

  find(id: number): PullRequest | undefined {
    return this.list().find((pr) => pr.id === id);
  }

  readonly load = oneAtATime(() => this.read());

  private async read(): Promise<void> {
    if (this.pendingSaves === 0) {
      const editsBefore = this.edits;
      try {
        const items = await this.backend.pullRequests();
        if (this.edits === editsBefore) {
          this.list.set(items);
          this.loaded.set(true);
          return;
        }
      } catch (error) {
        this.notices.error(error);
        return;
      }
    }
    this.isOutdated = true;
    void this.reloadOnceSaved();
  }

  setPriority(id: number, priority: Priority): Promise<void> {
    return this.save(id, { priority }, () => this.backend.setPriority(id, priority));
  }

  setNotes(id: number, notes: string): Promise<void> {
    return this.save(id, { notes }, () => this.backend.setNotes(id, notes));
  }

  /** A null reason clears the blocked status. */
  setBlocked(id: number, reason: string | null): Promise<void> {
    const change = { isBlocked: reason !== null, blockReason: reason ?? '' };
    return this.save(id, change, () => this.backend.setBlocked(id, reason));
  }

  setFollowUp(id: number, followUpAt: string | null): Promise<void> {
    return this.save(id, { followUpAt }, () => this.backend.setFollowUp(id, followUpAt));
  }

  setLabels(id: number, labelIds: number[]): Promise<void> {
    return this.save(id, { labelIds }, () => this.backend.setLabels(id, labelIds));
  }

  async openOnGitHub(id: number): Promise<void> {
    try {
      await this.backend.openPullRequest(id);
    } catch (error) {
      this.notices.error(error);
    }
  }

  /** Shows the change at once. If saving fails, puts back exactly the fields it touched. */
  private async save(id: number, change: Partial<LocalData>, send: () => Promise<void>): Promise<void> {
    const before = this.find(id)?.local;
    if (!before) return;
    this.edits++;
    this.pendingSaves++;
    this.patch(id, change);
    try {
      await send();
    } catch (error) {
      const fields = Object.keys(change) as (keyof LocalData)[];
      this.patch(id, Object.fromEntries(fields.map((field) => [field, before[field]])));
      this.notices.error(error);
    } finally {
      this.pendingSaves--;
      await this.reloadOnceSaved();
    }
  }

  private async reloadOnceSaved(): Promise<void> {
    if (this.isOutdated && this.pendingSaves === 0) {
      this.isOutdated = false;
      await this.load();
    }
  }

  private patch(id: number, change: Partial<LocalData>) {
    this.list.update((items) => items.map((pr) => (pr.id === id ? { ...pr, local: { ...pr.local, ...change } } : pr)));
  }
}
