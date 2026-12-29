import { Component, DestroyRef, computed, inject, input, linkedSignal, output, signal } from '@angular/core';

import { ConnectionStore } from '../../core/stores/connection.store';
import { Icon } from '../../shared/icon';

/** Decides the kind of token, because GitHub limits the read-only ones to one owner. */
export type Owners = 'one' | 'several';

/** Takes the token once, hands it to the Rust side and forgets it. */
@Component({
  selector: 'app-connect-form',
  imports: [Icon],
  template: `
    <form (submit)="connect($event, token)">
      <ol>
        <li>
          <div role="radiogroup" aria-labelledby="owners">
            <p id="owners">Whose repositories do you want to see?</p>
            <label>
              <input type="radio" name="owners" [checked]="chosen() === 'one'" (change)="chosen.set('one')" />
              One owner: me, or one organization
            </label>
            <label>
              <input type="radio" name="owners" [checked]="chosen() === 'several'" (change)="chosen.set('several')" />
              Several owners: me and my organization, for example
            </label>
          </div>
          @if (chosen() === 'one') {
            <p>
              The page opens with the right permission filled in: reading pull requests, nothing else. Choose the owner
              there, and under “Repository access” all repositories or the ones you want. An organization may have to
              approve the token before it shows private repositories.
            </p>
            <button type="button" class="button" (click)="store.openTokenPage('new_fine_grained')">
              Create a token on GitHub<app-icon name="external" />
            </button>
          } @else {
            <p>
              GitHub limits its read-only tokens to one owner, so this takes a classic token. The page opens with the
              “repo” scope ticked. Guard it well: PRFlow only reads, but whoever has that token can also change your
              repositories.
            </p>
            <p>
              If your organization uses single sign-on, choose “Configure SSO” next to the new token and authorize it.
            </p>
            <button type="button" class="button" (click)="store.openTokenPage('new_classic')">
              Create a token on GitHub<app-icon name="external" />
            </button>
          }
        </li>
        <li>
          <label for="token">Personal access token</label>
          <div class="row">
            <input
              #token
              id="token"
              type="password"
              class="input"
              autocomplete="off"
              spellcheck="false"
              placeholder="Paste it here"
              [disabled]="isBusy()"
            />
            <button class="button primary" [disabled]="isBusy()">{{ isBusy() ? 'Connecting…' : 'Connect' }}</button>
          </div>
          @if (problem(); as problem) {
            <p class="problem" role="alert">{{ problem }}</p>
          }
          <p class="hint">Windows Credential Manager keeps it safe on this PC. It is only ever sent to GitHub.</p>
        </li>
      </ol>
    </form>
  `,
  styles: `
    form {
      max-width: 540px;
    }
    ol {
      display: grid;
      gap: 18px;
      margin: 0;
      padding-left: 20px;
    }
    li::marker {
      color: var(--ink-faint);
      font-weight: 600;
    }
    #owners,
    label[for] {
      display: block;
      margin-bottom: 5px;
      font-weight: 600;
    }
    [role='radiogroup'] label {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 3px 0;
    }
    [role='radiogroup'] ~ p {
      margin: 8px 0;
      color: var(--ink-soft);
    }
    .row {
      display: flex;
      gap: 8px;
    }
    .problem {
      margin-top: 8px;
      color: var(--danger);
    }
    .hint {
      margin-top: 8px;
      color: var(--ink-faint);
    }
  `,
})
export class ConnectForm {
  /** For a page that keeps the form until then. Most take it away as soon as there is an account. */
  readonly connected = output<void>();
  /** Preselects an answer. Left out, it is the one that fits the token in use. */
  readonly owners = input<Owners>();

  private readonly destroyRef = inject(DestroyRef);
  protected readonly store = inject(ConnectionStore);
  private readonly suggested = computed<Owners>(
    () => this.owners() ?? (this.store.connection().tokenKind === 'classic' ? 'several' : 'one'),
  );
  protected readonly chosen = linkedSignal(this.suggested);
  protected readonly isBusy = signal(false);
  protected readonly problem = signal<string | null>(null);

  protected async connect(event: Event, field: HTMLInputElement) {
    event.preventDefault();
    const token = field.value.trim();
    field.value = '';
    if (!token) {
      this.problem.set('Paste a token first.');
      return;
    }
    this.isBusy.set(true);
    this.problem.set(null);
    const error = await this.store.connect(token);
    this.isBusy.set(false);
    if (error) this.problem.set(error.message);
    else if (!this.destroyRef.destroyed) this.connected.emit();
  }
}
