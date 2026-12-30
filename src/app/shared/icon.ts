import { Component, computed, input } from '@angular/core';

const circle = (x: number, y: number, radius: number) =>
  `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0`;
const RING = circle(8, 8, 5.75);

/** Line drawings on a 16 by 16 grid. */
const PATHS = {
  approved: `${RING}M5.5 8.25l1.75 1.75 3.25-3.75`,
  arrow: 'M3 8h10M9.5 4.5L13 8l-3.5 3.5',
  bell: 'M4.25 11.25V7a3.75 3.75 0 0 1 7.5 0v4.25l1 .75h-9.5zM6.75 14h2.5',
  blocked: `${RING}M4 4l8 8`,
  calendar: 'M2.75 3.75h10.5v9.5H2.75zM2.75 6.75h10.5M5.5 2.25v2.75M10.5 2.25v2.75',
  changes: `${RING}M6 6l4 4M10 6l-4 4`,
  chart: 'M2.5 13.25h11M4.75 10.75V7.5M8 10.75v-7M11.25 10.75v-5',
  check: 'M3.5 8.5l3 3 6-7',
  chevron: 'M4.5 6.25L8 9.75l3.5-3.5',
  clock: `${RING}M8 4.75V8l2.25 1.5`,
  close: 'M4 4l8 8M12 4l-8 8',
  closed: `${circle(4.25, 3.75, 1.75)}${circle(4.25, 12.25, 1.75)}${circle(11.75, 12.25, 1.75)}M4.25 5.5v5M11.75 10.5V7.75M9.9 1.9l3.7 3.7M13.6 1.9L9.9 5.6`,
  comment: 'M2.75 3.25h10.5v7.5H7.5L4.75 13v-2.25h-2z',
  copy: 'M5.75 5.75h7.5v7.5h-7.5zM10.25 5.75v-3h-7.5v7.5h3',
  dashboard: 'M2.75 2.75h4v5h-4zM9.25 2.75h4v3h-4zM9.25 8.25h4v5h-4zM2.75 10.25h4v3h-4z',
  document: 'M3.75 2.25H9.5l2.75 2.75v8.75h-8.5zM9.25 2.5v2.75H12M6 8.25h4M6 10.75h4',
  down: 'M8 3.5v9M4.5 9L8 12.5 11.5 9',
  draft: RING,
  expand: 'M9.75 2.75h3.5v3.5M13.25 2.75L9.25 6.75M6.25 13.25h-3.5v-3.5M2.75 13.25l4-4',
  external:
    'M9.25 2.75h4v4M13.25 2.75L7.5 8.5M11.5 9.5v3a.75.75 0 0 1-.75.75H3.5a.75.75 0 0 1-.75-.75V5.25a.75.75 0 0 1 .75-.75h3',
  inbox: 'M2.75 9.25h3l1 2h2.5l1-2h3M4.5 3.25h7l1.75 6v3.5H2.75v-3.5z',
  lock: 'M4 7.25h8v6H4zM5.75 7.25V5.5a2.25 2.25 0 0 1 4.5 0v1.75',
  merge: `${circle(4.25, 3.75, 1.75)}${circle(4.25, 12.25, 1.75)}${circle(11.75, 8.5, 1.75)}M4.25 5.5v5M4.5 5.5c.5 2 2.5 3 5.5 3`,
  note: 'M3.25 2.75h9.5v7l-3.5 3.5h-6zM9.25 13.25v-3.5h3.5M5.75 5.75h4.5M5.75 8.25h2.5',
  pencil: 'M10.75 2.75l2.5 2.5-7.75 7.75-3.25.75.75-3.25z',
  pie: `${RING}M8 2.25V8l4.05 4.05`,
  plus: 'M8 3.25v9.5M3.25 8h9.5',
  pull: `${circle(4.25, 3.75, 1.75)}${circle(4.25, 12.25, 1.75)}${circle(11.75, 12.25, 1.75)}M4.25 5.5v5M11.75 10.5V6.25a2 2 0 0 0-2-2H7.75M9.5 2.25l-2 2 2 2`,
  pulse: 'M1.75 8.5h2.5l2-5.25 3.25 9.5 2-4.25h2.75',
  review: `M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z${circle(8, 8, 1.75)}`,
  search: `${circle(7, 7, 4.25)}M10.25 10.25l3 3`,
  settings: `M2.25 4.75h6M11.75 4.75h2M2.25 11.25h2M7.75 11.25h6${circle(10, 4.75, 1.75)}${circle(6, 11.25, 1.75)}`,
  stale: 'M4.25 2.25h7.5M4.25 13.75h7.5M5 2.25c0 3 3 3.5 3 5.75s-3 2.75-3 5.75M11 2.25c0 3-3 3.5-3 5.75s3 2.75 3 5.75',
  sync: 'M13.25 8a5.25 5.25 0 0 1-9.4 3.2M2.75 8a5.25 5.25 0 0 1 9.4-3.2M12.5 2.25V5H9.75M3.5 13.75V11h2.75',
  trash: 'M2.75 4.25h10.5M6.25 4.25v-1.5h3.5v1.5M4.25 4.25l.6 9h6.3l.6-9',
  'trend-down': 'M1.75 4.5l4.25 4.25 2.5-2.5 5.5 5.25M10.5 11.5H14V8',
  'trend-up': 'M1.75 11.5L6 7.25l2.5 2.5L14 4.5M10.5 4.5H14V8',
  up: 'M8 12.5v-9M4.5 7L8 3.5 11.5 7',
  user: `${circle(8, 5.25, 2.5)}M3 13.25c.6-2.6 2.6-3.75 5-3.75s4.4 1.15 5 3.75`,
  users: `${circle(6, 5.5, 2.25)}M1.75 13c.4-2.3 2.1-3.5 4.25-3.5s3.85 1.2 4.25 3.5M10.5 3.45a2.25 2.25 0 0 1 0 4.1M12 9.8c1.25.5 2 1.6 2.25 3.2`,
  warning: 'M8 2.5l6 10.75H2zM8 6.5v3M8 11.25v.1',
} as const;

export type IconName = keyof typeof PATHS;

/** Decoration: whatever it stands for is also there in words. */
@Component({
  selector: 'app-icon',
  template: `<svg viewBox="0 0 16 16" [class.dashed]="name() === 'draft'"><path [attr.d]="path()" /></svg>`,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    svg {
      width: var(--icon-size, 16px);
      height: var(--icon-size, 16px);
      fill: none;
      stroke: currentColor;
      stroke-width: 1.5;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .dashed {
      stroke-dasharray: 2.6 2.5;
    }
  `,
  host: { 'aria-hidden': 'true' },
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => PATHS[this.name()]);
}
