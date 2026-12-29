import { Component, computed, inject, input, output } from '@angular/core';

import { Clock } from '../../core/clock';
import { formatRelative, morningIn, nextMonday, toLocalInput } from '../../core/time';

/** When to come back to a pull request, in the user's own time zone. */
@Component({
  selector: 'app-follow-up-editor',
  template: `
    <label for="follow-up">Follow up on</label>
    <div class="row">
      <input
        #field
        id="follow-up"
        type="datetime-local"
        class="input"
        min="2020-01-01T00:00"
        max="2099-12-31T23:59"
        [value]="local()"
        (change)="onChange(field)"
      />
      @if (at()) {
        <button type="button" class="button" (click)="atChange.emit(null)">Clear follow-up</button>
      }
    </div>
    <div class="row">
      <button type="button" class="button" (click)="atChange.emit(inDays(1))">Tomorrow</button>
      <button type="button" class="button" (click)="atChange.emit(inDays(3))">In 3 days</button>
      <button type="button" class="button" (click)="atChange.emit(monday())">Next Monday</button>
    </div>
    @if (at(); as at) {
      <p [class.due]="isDue()">Due {{ relative(at) }}</p>
    }
  `,
  styles: `
    label {
      display: block;
      padding-bottom: 5px;
      color: var(--paper-ink);
      font-weight: 600;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .row + .row {
      margin-top: 6px;
    }
    .input {
      flex: 1;
      min-width: 190px;
      border-color: var(--paper-line-strong);
      background: var(--paper-raised);
    }
    .button {
      border-color: var(--paper-line-strong);
      background: none;
      font-weight: 400;
    }
    .button:hover {
      background: var(--paper-raised);
    }
    p {
      margin-top: 6px;
      color: var(--paper-ink);
    }
    .due {
      font-weight: 600;
    }
  `,
})
export class FollowUpEditor {
  readonly at = input.required<string | null>();
  readonly atChange = output<string | null>();

  private readonly clock = inject(Clock);

  protected readonly local = computed(() => {
    const at = this.at();
    return at ? toLocalInput(at) : '';
  });
  protected readonly isDue = computed(() => Date.parse(this.at() ?? '') <= this.clock.now());

  protected onChange(field: HTMLInputElement) {
    if (!field.validity.valid) return; // half a date, while it is being typed
    this.atChange.emit(field.value ? new Date(field.value).toISOString() : null);
  }

  protected inDays(days: number): string {
    return morningIn(days, this.clock.now());
  }

  protected monday(): string {
    return nextMonday(this.clock.now());
  }

  protected relative(at: string): string {
    return formatRelative(at, this.clock.now());
  }
}
