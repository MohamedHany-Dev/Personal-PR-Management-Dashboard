import { Component, input } from '@angular/core';

import { Icon, IconName } from '../../shared/icon';

let nextId = 1;

/** A card of the dashboard: an icon, a title, one line that says more, and what belongs to it. */
@Component({
  selector: 'section[app-panel]',
  imports: [Icon],
  template: `
    <header>
      <span class="tile"><app-icon [name]="icon()" /></span>
      <div>
        <h2 [id]="id">{{ heading() }}</h2>
        <p>{{ about() }}</p>
      </div>
      <ng-content select=".action" />
    </header>
    <ng-content />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-width: 0;
      padding: 14px 16px 16px;
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: var(--surface);
    }
    header {
      display: flex;
      align-items: center;
      gap: 11px;
      margin-bottom: 12px;
    }
    header div {
      flex: 1;
      min-width: 0;
    }
    .tile {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--tone, var(--link)) 15%, transparent);
      color: var(--tone, var(--link));
    }
    h2 {
      font: 600 0.9375rem/1.3 var(--font-display);
    }
    p {
      color: var(--ink-soft);
      font-size: 0.75rem;
    }

    /* What the user added, on the ground that everything of theirs has. */
    :host(.own) {
      border-color: var(--own-line);
      background: var(--own);
      --tone: var(--own-ink);
    }
    :host(.own) p {
      color: var(--own-ink);
    }
  `,
  host: { '[attr.aria-labelledby]': 'id' },
})
export class Panel {
  readonly icon = input.required<IconName>();
  readonly heading = input.required<string>();
  readonly about = input.required<string>();
  protected readonly id = `panel-${nextId++}`;
}
