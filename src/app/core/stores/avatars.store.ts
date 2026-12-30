import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { oneAtATime } from '../one-at-a-time';
import { NoticeStore } from './notice.store';

/** The pictures people have on GitHub. Only the main window reads them: the widget shows nobody. */
@Injectable({ providedIn: 'root' })
export class AvatarStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);

  /** By login in small letters, because logins ignore case. */
  private readonly images = signal<ReadonlyMap<string, string>>(new Map());

  /** Reads them now, and again whenever a sync ends. */
  async start(): Promise<void> {
    let wasRunning = true; // PRFlow syncs as soon as it starts, maybe before this window listens
    await this.backend.onSyncStatus(({ isRunning }) => {
      if (wasRunning && !isRunning) void this.load();
      wasRunning = isRunning;
    });
    await this.load();
  }

  /** The address of someone's picture. Undefined for whoever has none. */
  find(login: string): string | undefined {
    return this.images().get(login.toLowerCase());
  }

  private readonly load = oneAtATime(() => this.read());

  private async read(): Promise<void> {
    try {
      const avatars = await this.backend.avatars();
      this.images.set(new Map(avatars.map(({ login, image }) => [login.toLowerCase(), image])));
    } catch (error) {
      this.notices.error(error);
    }
  }
}
