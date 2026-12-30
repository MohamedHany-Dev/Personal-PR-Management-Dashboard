import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  viewChild,
} from '@angular/core';

import { AccessibleRepository, MonitoredRepository } from '../../core/models';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { count } from '../../core/text';
import { Avatar } from '../../shared/avatar';
import { Icon } from '../../shared/icon';

export type Item = AccessibleRepository & { monitored: MonitoredRepository | undefined };

/** As many repositories as can be taken in at a glance. */
export const FEW = 12;

let nextId = 1;

/** The repositories of one owner, each on a small card to tick. Closed, it shows only those that are followed. */
@Component({
  selector: 'app-repository-box',
  imports: [Avatar, Icon],
  templateUrl: './repository-box.html',
  styleUrl: './repository-box.css',
  host: { role: 'group', '[attr.aria-labelledby]': 'id' },
})
export class RepositoryBox {
  readonly owner = input.required<string>();
  readonly items = input.required<readonly Item[]>();
  readonly isOpen = model.required<boolean>();
  /** They are what a search has found. All of them are shown then, whether the box is open or not. */
  readonly areFound = input.required<boolean>();

  private readonly store = inject(RepositoryStore);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly header = viewChild.required<ElementRef<HTMLButtonElement>>('header');
  protected readonly id = `repositories-${nextId++}`;

  private readonly followed = computed(() => this.items().filter((item) => item.monitored));

  /** The cards of a closed box. One that is unticked stays until the box is opened, so that a slip can be undone. */
  private readonly kept = linkedSignal<{ followed: number[]; isOpen: boolean }, ReadonlySet<number>>({
    source: () => ({ followed: this.followed().map((item) => item.id), isOpen: this.isOpen() }),
    computation: ({ followed, isOpen }, previous) =>
      new Set(isOpen || !previous ? followed : [...previous.value, ...followed]),
  });
  private readonly keptItems = computed(() => {
    const hasProblem = (item: Item) => Number(!!item.monitored?.error);
    return this.items()
      .filter((item) => this.kept().has(item.id))
      .sort((a, b) => hasProblem(b) - hasProblem(a));
  });
  private readonly shownWhenClosed = computed(() => {
    const items = this.keptItems();
    return items.length > FEW ? items.slice(0, FEW - 1) : items; // leaves room for "more"
  });

  private readonly areAllShown = computed(() => this.isOpen() || this.areFound());
  protected readonly shown = computed(() => (this.areAllShown() ? this.items() : this.shownWhenClosed()));
  protected readonly more = computed(() => (this.areAllShown() ? 0 : this.keptItems().length - this.shown().length));
  protected readonly canFold = computed(() => !this.areFound() && this.shownWhenClosed().length < this.items().length);

  protected readonly amount = computed(() => {
    const [followed, all] = [this.followed().length, this.items().length];
    if (this.areFound()) return `${all} found`;
    return followed ? `Following ${followed} of ${all}` : count(all, 'repository', 'repositories');
  });

  /** Opens the box, or closes it. */
  protected fold() {
    this.isOpen.update((isOpen) => !isOpen);
    const afterwards = () => {
      this.header().nativeElement.focus(); // "more" had it, and is gone
      if (!this.isOpen()) this.element.scrollIntoView({ block: 'nearest' }); // it was long, and may be far above now
    };
    afterNextRender(afterwards, { injector: this.injector });
  }

  protected async toggle(item: Item, box: HTMLInputElement) {
    await this.store.setMonitored([item], box.checked);
    box.checked = this.store.isMonitored(item.id); // saving may have failed
  }
}
