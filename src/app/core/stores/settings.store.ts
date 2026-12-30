import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { Settings } from '../models';
import { NoticeStore } from './notice.store';

@Injectable({ providedIn: 'root' })
export class SettingsStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);

  private readonly current = signal<Settings>({
    syncIntervalMinutes: 10,
    staleAfterDays: 7,
    theme: 'system',
    showWidget: true,
    announceNew: true,
  });
  readonly settings = this.current.asReadonly();

  async load(): Promise<void> {
    try {
      this.current.set(await this.backend.settings());
    } catch (error) {
      this.notices.error(error);
    }
  }

  async update(change: Partial<Settings>): Promise<void> {
    const before = this.current();
    const next = { ...before, ...change };
    this.current.set(next);
    try {
      await this.backend.updateSettings(next);
    } catch (error) {
      this.current.set(before);
      this.notices.error(error);
    }
  }
}
