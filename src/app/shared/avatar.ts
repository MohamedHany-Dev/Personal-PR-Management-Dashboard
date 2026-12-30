import { Component, computed, inject, input } from '@angular/core';

import { Reviewer } from '../core/models';
import { AvatarStore } from '../core/stores/avatars.store';

/** The picture someone has on GitHub, in a circle, or their initials when there is none. */
@Component({
  selector: 'app-avatar',
  template: `
    @if (image(); as image) {
      <img [src]="image" alt="" draggable="false" />
    } @else {
      {{ initials() }}
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      place-items: center;
      flex: none;
      vertical-align: top; /* pictures and initials have different baselines */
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
    img {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: cover;
      /* So that a white picture has an edge on white, and a black one on black. */
      outline: 1px solid color-mix(in srgb, var(--ink) 18%, transparent);
      outline-offset: -1px;
    }
  `,
  host: { 'aria-hidden': 'true' },
})
export class Avatar {
  readonly login = input.required<string>();
  /** A team can be called like a person, but has no picture. */
  readonly kind = input<Reviewer['kind']>('user');

  private readonly avatars = inject(AvatarStore);

  protected readonly image = computed(() => (this.kind() === 'user' ? this.avatars.find(this.login()) : undefined));
  protected readonly initials = computed(() => {
    const words = this.login()
      .split('/')
      .at(-1)!
      .split(/[-_.[\]]+/)
      .filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
  });
}
