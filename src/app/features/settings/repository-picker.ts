import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, output, signal, untracked } from '@angular/core';

import { ConnectionStore } from '../../core/stores/connection.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { count } from '../../core/text';
import { Icon } from '../../shared/icon';
import { FEW, Item, RepositoryBox } from './repository-box';

/** Ticks the repositories to follow: one by one, per owner, or all at once. */
@Component({
  selector: 'app-repository-picker',
  imports: [Icon, NgTemplateOutlet, RepositoryBox],
  templateUrl: './repository-picker.html',
  styleUrl: './repository-picker.css',
})
export class RepositoryPicker {
  /** The token covers too little, and the user wants to use another one. */
  readonly tokenTooNarrow = output<void>();

  protected readonly store = inject(RepositoryStore);
  protected readonly account = inject(ConnectionStore);
  protected readonly isConnected = computed(() => this.account.connection().isConnected);
  protected readonly tokenKind = computed(() => this.account.connection().tokenKind);
  protected readonly query = signal('');
  protected readonly search = computed(() => this.query().trim().toLowerCase());
  /** The boxes that were opened or closed by hand, by owner. */
  private readonly boxes = signal<ReadonlyMap<string, boolean>>(new Map());

  /** What GitHub lists, and what is followed although GitHub does not list it any more. */
  private readonly all = computed<Item[]>(() => {
    const monitored = new Map(this.store.monitored().map((repository) => [repository.id, repository]));
    const listed = this.store.accessible().map((r) => ({ ...r, monitored: monitored.get(r.id) }));
    const ids = new Set(listed.map((r) => r.id));
    const others = this.store.monitored().filter((r) => !ids.has(r.id));
    return [...listed, ...others.map((r) => ({ ...r, isArchived: false, monitored: r }))];
  });

  protected readonly shown = computed(() =>
    this.all().filter((r) => `${r.owner}/${r.name}`.toLowerCase().includes(this.search())),
  );

  protected readonly owners = computed(() => {
    const owners = new Map<string, Item[]>();
    for (const item of this.shown()) {
      owners.set(item.owner, [...(owners.get(item.owner) ?? []), item]);
    }
    return [...owners]
      .map(([name, items]) => ({ name, items: items.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly summary = computed(
    () => `Following ${this.store.monitored().length} of ${count(this.all().length, 'repository', 'repositories')}`,
  );

  constructor() {
    effect(() => {
      if (this.isConnected()) untracked(() => void this.store.loadAccessible());
    });
  }

  /** In a long list, what is followed would be hard to find among everything else. */
  protected isOpen(owner: string): boolean {
    return this.boxes().get(owner) ?? this.all().length <= FEW;
  }

  protected setOpen(owner: string, isOpen: boolean) {
    this.boxes.update((boxes) => new Map(boxes).set(owner, isOpen));
  }

  /** Nothing can change in an archived repository, so selecting many leaves them out. */
  protected selectable(items: readonly Item[]): Item[] {
    return items.filter((item) => !item.isArchived);
  }

  protected isAnySelected(items: readonly Item[]): boolean {
    return items.some((item) => item.monitored);
  }

  protected areAllSelected(items: readonly Item[]): boolean {
    return this.selectable(items).every((item) => item.monitored);
  }

  protected select(items: readonly Item[]) {
    void this.store.setMonitored(
      this.selectable(items).filter((item) => !item.monitored),
      true,
    );
  }

  protected clear(items: readonly Item[]) {
    void this.store.setMonitored(
      items.filter((item) => item.monitored),
      false,
    );
  }

  protected selectOrClear(items: readonly Item[]) {
    if (this.areAllSelected(items)) this.clear(items);
    else this.select(items);
  }
}
