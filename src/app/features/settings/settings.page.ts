import { Component, ElementRef, Injector, afterNextRender, inject, signal, viewChild } from '@angular/core';

import { Clock } from '../../core/clock';
import { Theme } from '../../core/models';
import { ConnectionStore } from '../../core/stores/connection.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { SettingsStore } from '../../core/stores/settings.store';
import { SyncStore } from '../../core/stores/sync.store';
import { formatDateTime, formatRelative } from '../../core/time';
import { version } from '../../../../package.json';
import { ConnectForm } from './connect-form';
import { LabelSettings } from './label-settings';
import { RepositoryPicker } from './repository-picker';

@Component({
  selector: 'app-settings-page',
  imports: [ConnectForm, LabelSettings, RepositoryPicker],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.css',
})
export class SettingsPage {
  protected readonly account = inject(ConnectionStore);
  protected readonly connection = this.account.connection;
  protected readonly status = inject(SyncStore).status;
  protected readonly now = inject(Clock).now;
  private readonly store = inject(SettingsStore);
  private readonly repositories = inject(RepositoryStore);
  protected readonly settings = this.store.settings;

  /** Which question the account section is asking. */
  protected readonly asks = signal<
    'nothing' | 'for a token' | 'for a token that covers more' | 'whether to disconnect'
  >('nothing');
  private readonly form = viewChild<ConnectForm, ElementRef<HTMLElement>>(ConnectForm, { read: ElementRef });
  private readonly injector = inject(Injector);

  protected readonly version = version;
  protected readonly intervals = [
    { minutes: 0, name: 'Only when I ask' },
    { minutes: 5, name: 'Every 5 minutes' },
    { minutes: 10, name: 'Every 10 minutes' },
    { minutes: 15, name: 'Every 15 minutes' },
    { minutes: 30, name: 'Every 30 minutes' },
    { minutes: 60, name: 'Every hour' },
  ];
  protected readonly themes: { id: Theme; name: string }[] = [
    { id: 'system', name: 'Same as Windows' },
    { id: 'light', name: 'Light' },
    { id: 'dark', name: 'Dark' },
  ];

  protected readonly formatRelative = formatRelative;
  protected readonly formatDateTime = formatDateTime;

  /** Asked further down, in the list of repositories. The focus brings the form into sight. */
  protected onTokenTooNarrow() {
    this.asks.set('for a token that covers more');
    afterNextRender(() => this.form()?.nativeElement.querySelector<HTMLElement>('input:checked')?.focus(), {
      injector: this.injector,
    });
  }

  /** The new token may see other repositories. */
  protected onReplaced() {
    this.asks.set('nothing');
    void this.repositories.loadAccessible();
  }

  protected async disconnect() {
    this.asks.set('nothing');
    await this.account.disconnect();
  }

  protected setInterval(minutes: string) {
    void this.store.update({ syncIntervalMinutes: Number(minutes) });
  }

  protected setTheme(theme: Theme) {
    void this.store.update({ theme });
  }

  protected async toggle(setting: 'announceNew' | 'showWidget', box: HTMLInputElement) {
    await this.store.update({ [setting]: box.checked });
    box.checked = this.settings()[setting]; // saving may have failed
  }

  protected setStaleAfter(field: HTMLInputElement) {
    const days = field.valueAsNumber;
    if (Number.isInteger(days) && days >= 1 && days <= 90) {
      void this.store.update({ staleAfterDays: days });
    } else {
      field.value = String(this.settings().staleAfterDays);
    }
  }

  /** Unlike `formatRelative`, never "just now": this is still to come. */
  protected soon(at: string): string {
    return Date.parse(at) - this.now() < 60_000 ? 'in less than a minute' : formatRelative(at, this.now());
  }

  protected formatNumber(value: number): string {
    return value.toLocaleString('en');
  }
}
