import { Component, computed, inject, input, output, signal } from '@angular/core';

import { LABEL_COLORS } from '../../core/models';
import { LabelStore } from '../../core/stores/labels.store';
import { Icon } from '../../shared/icon';
import { LabelChip } from '../../shared/label-chip';

/** Ticks labels on and off, and makes a new one without leaving the pull request. */
@Component({
  selector: 'app-label-picker',
  imports: [Icon, LabelChip],
  template: `
    <fieldset>
      <legend>Labels</legend>
      <div class="chosen">
        @for (label of chosen(); track label.id) {
          <app-label-chip [label]="label" />
        }
        <button type="button" class="button" popovertarget="label-picker"><app-icon name="plus" />Edit labels</button>
      </div>
      <div popover id="label-picker">
        <ul>
          @for (label of store.labels(); track label.id) {
            <li>
              <label>
                <input type="checkbox" [checked]="labelIds().includes(label.id)" (change)="toggle(label.id)" />
                <app-label-chip [label]="label" />
              </label>
            </li>
          }
        </ul>
        <form (submit)="add($event, name)">
          <input #name class="input" maxlength="40" placeholder="New label" aria-label="New label" />
          <button class="button">Add</button>
        </form>
        @if (problem(); as problem) {
          <p role="alert">{{ problem }}</p>
        }
      </div>
    </fieldset>
  `,
  styles: `
    legend {
      padding: 0 0 5px;
      color: var(--paper-ink);
      font-weight: 600;
    }
    .chosen {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
    }
    .chosen .button {
      min-height: 22px;
      padding: 0 8px 0 5px;
      border: 1px dashed var(--paper-line-strong);
      border-radius: 11px;
      background: none;
      color: var(--paper-ink);
      font-size: 0.71875rem;
      --icon-size: 12px;
    }
    .chosen .button:hover {
      background: var(--paper-raised);
    }
    [popover] {
      width: 250px;
    }
    ul {
      max-height: 230px;
      overflow: auto;
    }
    label {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 5px 6px;
      border-radius: var(--radius-small);
    }
    label:hover {
      background: var(--surface-hover);
    }
    form {
      display: flex;
      gap: 6px;
      padding: 6px;
    }
    ul:not(:empty) + form {
      margin-top: 6px;
      border-top: 1px solid var(--line);
      padding-top: 12px;
    }
    p {
      padding: 0 6px 6px;
      color: var(--danger);
    }
  `,
})
export class LabelPicker {
  readonly labelIds = input.required<readonly number[]>();
  readonly labelIdsChange = output<number[]>();

  protected readonly store = inject(LabelStore);
  protected readonly problem = signal<string | null>(null);
  protected readonly chosen = computed(() => this.labelIds().flatMap((id) => this.store.byId().get(id) ?? []));

  protected toggle(id: number) {
    const ids = this.labelIds();
    this.labelIdsChange.emit(ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]);
  }

  protected async add(event: Event, field: HTMLInputElement) {
    event.preventDefault();
    const name = field.value.trim();
    if (!name) return;
    const result = await this.store.create({ name, color: this.unusedColor() });
    if ('kind' in result) {
      this.problem.set(result.message);
      return;
    }
    this.problem.set(null);
    field.value = '';
    this.toggle(result.id);
  }

  /** The colour used least so far. It can be changed in the settings. */
  private unusedColor() {
    const uses = (color: string) => this.store.labels().filter((label) => label.color === color).length;
    return [...LABEL_COLORS].sort((a, b) => uses(a) - uses(b))[0];
  }
}
