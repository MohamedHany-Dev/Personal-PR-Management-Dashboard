import { Component, computed, input } from '@angular/core';

/** Initials in a circle. PRFlow does not load pictures, so nothing is fetched from the web. */
@Component({
  selector: 'app-avatar',
  template: '{{ initials() }}',
  styles: `
    :host {
      display: inline-grid;
      place-items: center;
      flex: none;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--surface-selected);
      color: var(--ink-soft);
      font-size: 0.5625rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      line-height: 1;
    }
  `,
  host: { 'aria-hidden': 'true' },
})
export class Avatar {
  readonly login = input.required<string>();

  protected readonly initials = computed(() => {
    const words = this.login()
      .split('/')
      .at(-1)!
      .split(/[-_.[\]]+/)
      .filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
  });
}
