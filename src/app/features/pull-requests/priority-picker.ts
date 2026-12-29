import { Component, input, output } from '@angular/core';

import { Priority } from '../../core/models';
import { PriorityBars } from '../../shared/priority-bars';
import { PRIORITIES } from './names';

@Component({
  selector: 'app-priority-picker',
  imports: [PriorityBars],
  template: `
    <fieldset>
      <legend>Priority</legend>
      <div class="options">
        @for (option of priorities; track option.id) {
          <label [class.chosen]="option.id === priority()">
            <input
              type="radio"
              name="priority"
              class="visually-hidden"
              [checked]="option.id === priority()"
              (change)="priorityChange.emit(option.id)"
            />
            <app-priority-bars [priority]="option.id" />
            {{ option.name }}
          </label>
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
    .options {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      border: 1px solid var(--paper-line-strong);
      border-radius: var(--radius-small);
      background: var(--paper-raised);
      overflow: hidden;
    }
    label {
      display: grid;
      justify-items: center;
      gap: 2px;
      padding: 6px 2px 5px;
      font-size: 0.75rem;
    }
    label + label {
      border-left: 1px solid var(--paper-line);
    }
    label:hover {
      background: var(--paper);
    }
    .chosen,
    .chosen:hover {
      background: var(--paper-line);
      font-weight: 600;
    }
    label:has(:focus-visible) {
      outline: 2px solid var(--focus);
      outline-offset: -2px;
    }
  `,
})
export class PriorityPicker {
  readonly priority = input.required<Priority>();
  readonly priorityChange = output<Priority>();

  protected readonly priorities = PRIORITIES;
}
