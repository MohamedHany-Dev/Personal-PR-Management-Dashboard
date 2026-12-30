import { Component, computed, input, signal } from '@angular/core';

import { AMOUNTS, ticks } from './scale';
import { smoothLine } from './smooth-line';

export interface Series {
  name: string;
  /** Which of the colours in styles.css it has. */
  tone: 'opened' | 'merged' | 'closed' | 'time';
  /** One for each step. Null where there is nothing to show. */
  values: readonly (number | null)[];
}

export interface Step {
  /** Such as "Dec 29", under the chart. */
  name: string;
  /** Such as "Dec 23 – Dec 29", wherever there is room for it. */
  fullName: string;
  /** What to add to the value. */
  detail?: string;
}

/**
 * Lines or columns over time. The mouse, or the arrow keys, pick a step and show its
 * numbers. Screen readers get all of them as a table.
 */
@Component({
  selector: 'app-chart',
  templateUrl: './chart.html',
  styleUrl: './chart.css',
})
export class Chart {
  readonly kind = input.required<'lines' | 'columns'>();
  readonly label = input.required<string>();
  /** What a step is, such as "Week". */
  readonly unit = input.required<string>();
  readonly steps = input.required<readonly Step[]>();
  readonly series = input.required<readonly Series[]>();
  /** How far apart the marks on the axis can be. */
  readonly marks = input(AMOUNTS);
  readonly format = input<(value: number) => string>(String);
  /** What to say where there is no value. */
  readonly none = input('–');

  protected readonly ticks = computed(() => {
    const values = this.series().flatMap((one) => one.values);
    return ticks(Math.max(0, ...values.map((value) => value ?? 0)), this.marks());
  });

  /** Every value with its place on the plot, in per cent from the lower left corner. */
  protected readonly drawn = computed(() => {
    const [amount, top] = [this.steps().length, this.ticks()[this.ticks().length - 1]];
    return this.series().map(({ name, tone, values }) => {
      const points = values.flatMap((value, index) =>
        value === null ? [] : [{ index, x: ((index + 0.5) / amount) * 100, y: (value / top) * 100 }],
      );
      return { name, tone, points, path: smoothLine(points.map(({ x, y }) => ({ x, y: 100 - y }))) };
    });
  });

  private readonly picked = signal<number | null>(null);
  protected readonly active = computed(() => {
    const index = this.picked();
    if (index === null) return null;
    return {
      index,
      x: ((index + 0.5) / this.steps().length) * 100,
      isLate: index >= this.steps().length / 2,
      ...this.steps()[index],
      values: this.series().map(({ name, tone, values }) => ({ name, tone, value: this.write(values[index]) })),
    };
  });

  protected write(value: number | null): string {
    return value === null ? this.none() : this.format()(value);
  }

  protected point(event: PointerEvent) {
    const { left, width } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.pick(Math.floor(((event.clientX - left) / width) * this.steps().length));
  }

  protected enter() {
    if (this.picked() === null) this.pick(Infinity);
  }

  protected leave() {
    this.picked.set(null);
  }

  protected press(event: KeyboardEvent) {
    const index = this.picked() ?? Infinity;
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: Infinity }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.pick(next);
  }

  private pick(index: number) {
    this.picked.set(Math.max(0, Math.min(index, this.steps().length - 1)));
  }
}
