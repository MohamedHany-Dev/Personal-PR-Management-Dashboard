import { Component, input } from '@angular/core';

import { GitHubLabel } from '../core/models';

/** A label as it is on GitHub, in its colour there. Unlike the user's own, it has no violet ground and no dot. */
@Component({
  selector: 'app-github-label',
  template: '{{ label().name }}',
  styles: `
    :host {
      display: inline-block;
      max-width: 170px;
      padding: 0 7px;
      border: 1px solid color-mix(in srgb, var(--color) 55%, var(--line-strong));
      border-radius: 10px;
      background: color-mix(in srgb, var(--color) 18%, transparent);
      color: var(--ink);
      font-size: 0.71875rem;
      line-height: 18px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
  host: { '[style.--color]': `'#' + label().color`, '[title]': 'label().name' },
})
export class GitHubLabelChip {
  readonly label = input.required<GitHubLabel>();
}
