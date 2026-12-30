import { Component, computed, inject } from '@angular/core';

import { formatDay, formatDuration } from '../../core/time';
import { Chart, Series, Step } from '../../shared/charts/chart';
import { DURATIONS } from '../../shared/charts/scale';
import { Panel } from './panel';
import { Trends } from './trends';
import { Week } from './weeks';

/** Such as "Dec 23 – Dec 29". */
export function nameOf(week: Week): string {
  return [week.firstDay, week.lastDay].map((day) => formatDay(new Date(day).toISOString())).join(' – ');
}

function toStep(week: Week): Step {
  return { name: formatDay(new Date(week.lastDay).toISOString()), fullName: nameOf(week) };
}

/** How much was opened, merged and closed in each of the last weeks. */
@Component({
  selector: 'app-velocity-chart',
  imports: [Chart, Panel],
  template: `
    <section app-panel icon="trend-up" heading="PR velocity" about="Opened, merged and closed per week, up to today">
      <app-chart
        kind="lines"
        label="Three lines, one point per week"
        unit="Week"
        [steps]="steps()"
        [series]="series()"
      />
    </section>
  `,
  styles: ':host { display: grid }',
})
export class VelocityChart {
  private readonly weeks = inject(Trends).weeks;

  protected readonly steps = computed(() => this.weeks().map(toStep));
  protected readonly series = computed((): Series[] => [
    { name: 'Opened', tone: 'opened', values: this.weeks().map((week) => week.opened) },
    { name: 'Merged', tone: 'merged', values: this.weeks().map((week) => week.merged) },
    { name: 'Closed', tone: 'closed', values: this.weeks().map((week) => week.closed) },
  ]);
}

/** How long it took from opening to merging, for what was merged in each of the last weeks. */
@Component({
  selector: 'app-cycle-time-chart',
  imports: [Chart, Panel],
  template: `
    <section app-panel icon="clock" heading="Average cycle time" about="From opening to merging, per week">
      <app-chart
        kind="columns"
        label="One column per week"
        unit="Week"
        none="nothing merged"
        [steps]="steps()"
        [series]="series()"
        [marks]="marks"
        [format]="format"
      />
    </section>
  `,
  styles: ':host { display: grid; --tone: var(--time) }',
})
export class CycleTimeChart {
  private readonly weeks = inject(Trends).weeks;

  protected readonly marks = DURATIONS;
  protected readonly format = formatDuration;
  protected readonly steps = computed(() =>
    this.weeks().map((week) => ({ ...toStep(week), detail: week.merged ? `${week.merged} merged` : undefined })),
  );
  protected readonly series = computed((): Series[] => [
    { name: 'Average', tone: 'time', values: this.weeks().map((week) => week.cycleTime) },
  ]);
}
