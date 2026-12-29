import { Component, input } from '@angular/core';

import { Label } from '../core/models';

/** One of the user's own labels. */
@Component({
  selector: 'app-label-chip',
  template: '<i aria-hidden="true"></i>{{ label().name }}',
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      max-width: 170px;
      padding: 0 7px 0 6px;
      border: 1px solid var(--paper-line);
      border-radius: 10px;
      background: var(--paper);
      color: var(--ink);
      font-size: 0.71875rem;
      line-height: 18px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    i {
      flex: none;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--dot);
    }
  `,
  host: { '[style.--dot]': `'var(--label-' + label().color + ')'` },
})
export class LabelChip {
  readonly label = input.required<Label>();
}
