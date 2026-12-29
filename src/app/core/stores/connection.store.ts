import { Injectable, inject, signal } from '@angular/core';

import { Backend, toAppError } from '../backend/backend';
import { AppError, Connection, DISCONNECTED, TokenPage } from '../models';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';

/** The connected GitHub account. Never holds the token. */
@Injectable({ providedIn: 'root' })
export class ConnectionStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);
  private readonly pullRequests = inject(PullRequestStore);

  private readonly current = signal<Connection>(DISCONNECTED);
  readonly connection = this.current.asReadonly();

  async load(): Promise<void> {
    try {
      this.current.set(await this.backend.connection());
    } catch (error) {
      this.notices.error(error);
    }
  }

  /** Resolves to the reason when GitHub or PRFlow refuses the token. */
  async connect(token: string): Promise<AppError | null> {
    try {
      this.current.set(await this.backend.connect(token));
    } catch (error) {
      return toAppError(error);
    }
    await this.pullRequests.load(); // which ones are mine depends on the account
    return null;
  }

  async disconnect(): Promise<void> {
    try {
      this.current.set(await this.backend.disconnect());
    } catch (error) {
      this.notices.error(error);
    }
    await this.pullRequests.load();
  }

  async openTokenPage(page: TokenPage): Promise<void> {
    try {
      await this.backend.openTokenPage(page);
    } catch (error) {
      this.notices.error(error);
    }
  }
}
