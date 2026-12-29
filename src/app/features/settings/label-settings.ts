import { Component, inject, signal } from '@angular/core';

import { AppError, LABEL_COLORS, Label, LabelColor, LabelInput } from '../../core/models';
import { LabelStore } from '../../core/stores/labels.store';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { count } from '../../core/text';
import { Icon } from '../../shared/icon';
import { LabelChip } from '../../shared/label-chip';

const SUGGESTIONS: readonly LabelInput[] = [
  { name: 'Backend', color: 'blue' },
  { name: 'Frontend', color: 'purple' },
  { name: 'Bug Fix', color: 'red' },
  { name: 'Feature', color: 'green' },
  { name: 'Needs Follow-up', color: 'orange' },
  { name: 'Blocking', color: 'pink' },
  { name: 'Production', color: 'teal' },
];

@Component({
  selector: 'app-label-settings',
  imports: [Icon, LabelChip],
  templateUrl: './label-settings.html',
  styleUrl: './label-settings.css',
})
export class LabelSettings {
  protected readonly store = inject(LabelStore);
  private readonly pullRequests = inject(PullRequestStore);

  protected readonly colors = LABEL_COLORS;
  protected readonly problem = signal<string | null>(null);
  /** The label that is about to be deleted. */
  protected readonly doomed = signal<number | null>(null);
  /** Only for someone who starts without labels, and then until they leave the page. */
  private readonly startedEmpty = this.store.labels().length === 0;

  protected suggestions(): readonly LabelInput[] {
    if (!this.startedEmpty) return [];
    const taken = this.store.labels().map((label) => label.name.toLowerCase());
    return SUGGESTIONS.filter((suggestion) => !taken.includes(suggestion.name.toLowerCase()));
  }

  protected async add(input: LabelInput): Promise<boolean> {
    const result = await this.store.create(input);
    return this.report('kind' in result ? result : null);
  }

  protected async addNamed(event: Event, name: HTMLInputElement, color: HTMLSelectElement) {
    event.preventDefault();
    if (!name.value.trim()) return;
    if (await this.add({ name: name.value, color: color.value as LabelColor })) name.value = '';
  }

  protected async rename(label: Label, field: HTMLInputElement) {
    if (field.value.trim() === label.name) {
      field.value = label.name;
    } else if (!this.report(await this.store.update(label.id, { name: field.value, color: label.color }))) {
      field.value = label.name;
    }
  }

  protected async recolor(label: Label, field: HTMLSelectElement) {
    const color = field.value as LabelColor;
    if (!this.report(await this.store.update(label.id, { name: label.name, color }))) {
      field.value = label.color;
    }
  }

  protected delete(label: Label) {
    this.doomed.set(null);
    void this.store.delete(label.id);
  }

  protected uses(label: Label): string {
    const amount = this.pullRequests.items().filter((pr) => pr.local.labelIds.includes(label.id)).length;
    if (!amount) return 'No open pull request has it.';
    return `${count(amount, 'pull request')} ${amount === 1 ? 'has' : 'have'} it.`;
  }

  /** Shows why something was refused. Resolves to whether it worked. */
  private report(error: AppError | null): boolean {
    this.problem.set(error?.message ?? null);
    return error === null;
  }
}
