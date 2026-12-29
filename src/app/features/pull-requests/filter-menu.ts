import { Component, computed, input, output, signal } from '@angular/core';

import { Icon } from '../../shared/icon';

export interface Choice<T> {
  value: T;
  name: string;
  /** How many pull requests on this page it applies to. */
  count: number;
  /** Choices with the same heading stand together under it. */
  group?: string;
}

/** Longer lists get a box to find something in them. */
const LONG = 8;

let nextId = 1;

/** A button that opens a list to tick. The button names what is ticked. */
@Component({
  selector: 'app-filter-menu',
  imports: [Icon],
  template: `
    <button type="button" class="button" [class.active]="selected().length" [attr.popovertarget]="id">
      <span>{{ label() }}</span>
      @if (summary(); as summary) {
        <b>{{ summary }}</b>
      }
      <app-icon name="chevron" />
    </button>
    <div popover role="group" [id]="id" [attr.aria-label]="'Filter by ' + label().toLowerCase()">
      @if (choices().length > long) {
        <input
          type="search"
          class="input"
          placeholder="Find"
          [attr.aria-label]="'Find in ' + label().toLowerCase()"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
      }
      <div class="choices">
        @for (group of groups(); track group.name) {
          @if (group.name) {
            <h3>{{ group.name }}</h3>
          }
          <ul>
            @for (choice of group.choices; track choice.value) {
              <li>
                <label>
                  <input
                    type="checkbox"
                    [checked]="selected().includes(choice.value)"
                    (change)="toggle(choice.value)"
                  />
                  <span class="name">{{ choice.name }}</span>
                  &ngsp;<span class="count">{{ choice.count }}</span>
                </label>
              </li>
            }
          </ul>
        } @empty {
          <p>{{ query() ? 'No match' : 'Nothing to choose from' }}</p>
        }
      </div>
    </div>
  `,
  styles: `
    .button {
      border-color: var(--line);
      font-weight: 400;
      color: var(--ink-soft);
    }
    .button app-icon {
      margin-right: -4px;
      --icon-size: 14px;
    }
    .active {
      border-color: var(--line-strong);
      background: var(--surface-selected);
      color: var(--ink);
    }
    b {
      max-width: 130px;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 600;
    }
    .choices {
      min-width: 190px;
      max-height: 320px;
      overflow: auto;
    }
    .input + .choices {
      margin-top: 6px;
    }
    h3 {
      padding: 5px 8px 3px;
      color: var(--ink-faint);
      font: 600 0.71875rem/1.4 var(--font);
    }
    ul + h3 {
      margin-top: 6px;
      padding-top: 9px;
      border-top: 1px solid var(--line);
    }
    label {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 5px 8px;
      border-radius: var(--radius-small);
    }
    label:hover {
      background: var(--surface-hover);
    }
    .name {
      flex: 1;
      max-width: 300px;
      overflow-wrap: anywhere;
    }
    .count {
      margin-left: 12px;
      color: var(--ink-faint);
      font-variant-numeric: tabular-nums;
    }
    p {
      padding: 6px 8px;
      color: var(--ink-faint);
    }
  `,
})
export class FilterMenu<T> {
  readonly label = input.required<string>();
  readonly choices = input.required<readonly Choice<T>[]>();
  readonly selected = input.required<readonly T[]>();
  /** Lets only one be ticked at a time. */
  readonly single = input(false);
  readonly selectedChange = output<T[]>();

  protected readonly id = `filter-menu-${nextId++}`;
  protected readonly long = LONG;
  protected readonly query = signal('');

  /** The choices that match what was typed. Those without a heading form a group of their own. */
  protected readonly groups = computed(() => {
    const query = this.query().trim().toLowerCase();
    const groups = new Map<string, Choice<T>[]>();
    for (const choice of this.choices().filter(({ name }) => name.toLowerCase().includes(query))) {
      const name = choice.group ?? '';
      groups.set(name, [...(groups.get(name) ?? []), choice]);
    }
    return [...groups].map(([name, choices]) => ({ name, choices }));
  });

  protected readonly summary = computed(() => {
    const [first, ...others] = this.selected();
    if (first === undefined) return null;
    const name = this.choices().find((choice) => choice.value === first)?.name ?? '1';
    return others.length ? `${name} +${others.length}` : name;
  });

  protected toggle(value: T) {
    const selected = this.selected();
    if (selected.includes(value)) {
      this.selectedChange.emit(selected.filter((other) => other !== value));
    } else {
      this.selectedChange.emit(this.single() ? [value] : [...selected, value]);
    }
  }
}
