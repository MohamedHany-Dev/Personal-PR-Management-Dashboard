import { Component, computed, input } from '@angular/core';

import { Priority } from '../core/models';

const LEVEL: Record<Priority, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

/** Four rising bars, like a signal meter. Only critical has a colour. */
@Component({
  selector: 'app-priority-bars',
  template: `
    <svg viewBox="0 0 16 16" [class.critical]="priority() === 'critical'">
      @for (bar of bars(); track $index) {
        <rect
          width="2.75"
          rx="0.9"
          [attr.x]="bar.x"
          [attr.y]="14 - bar.height"
          [attr.height]="bar.height"
          [class.on]="bar.isOn"
        />
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    svg {
      width: 16px;
      height: 16px;
    }
    rect {
      fill: var(--paper-line-strong);
      opacity: 0.35;
    }
    .on {
      fill: var(--ink);
      opacity: 1;
    }
    .critical .on {
      fill: var(--changes);
    }
  `,
  host: { 'aria-hidden': 'true' },
})
export class PriorityBars {
  readonly priority = input.required<Priority>();

  protected readonly bars = computed(() =>
    [0, 1, 2, 3].map((index) => ({
      x: 1 + index * 3.75,
      height: 3 + index * 2.75,
      isOn: index < LEVEL[this.priority()],
    })),
  );
}
