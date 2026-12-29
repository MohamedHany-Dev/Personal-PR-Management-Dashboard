import { Injectable, computed, inject, signal } from '@angular/core';

import { Backend, toAppError } from '../backend/backend';
import { AppError, Label, LabelInput } from '../models';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';

/** The user's own labels. GitHub's repository labels are a different thing and never change. */
@Injectable({ providedIn: 'root' })
export class LabelStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);
  private readonly pullRequests = inject(PullRequestStore);

  private readonly list = signal<Label[]>([]);
  readonly labels = this.list.asReadonly();
  readonly byId = computed(() => new Map(this.list().map((label) => [label.id, label])));

  async load(): Promise<void> {
    try {
      this.list.set(await this.backend.labels());
    } catch (error) {
      this.notices.error(error);
    }
  }

  /** Resolves to the new label, or to the reason it was refused, such as a name already in use. */
  async create(input: LabelInput): Promise<Label | AppError> {
    try {
      const label = await this.backend.createLabel(input);
      await this.load();
      return label;
    } catch (error) {
      return toAppError(error);
    }
  }

  async update(id: number, input: LabelInput): Promise<AppError | null> {
    try {
      await this.backend.updateLabel(id, input);
      await this.load();
      return null;
    } catch (error) {
      return toAppError(error);
    }
  }

  /** Also takes the label off every pull request that has it. */
  async delete(id: number): Promise<void> {
    try {
      await this.backend.deleteLabel(id);
    } catch (error) {
      this.notices.error(error);
    }
    await Promise.all([this.load(), this.pullRequests.load()]);
  }
}
