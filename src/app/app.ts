import { Component, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';

import { Backend } from './core/backend/backend';
import { Startup } from './core/startup';
import { Notices } from './shell/notices';
import { Sidebar } from './shell/sidebar';

@Component({
  selector: 'app-root',
  imports: [Notices, RouterOutlet, Sidebar],
  template: `
    @if (failure(); as failure) {
      <main class="failure">
        <h1>PRFlow cannot start</h1>
        <p>{{ failure.message }}</p>
      </main>
    } @else {
      <app-sidebar />
      <main><router-outlet /></main>
      <app-notices />
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 224px minmax(0, 1fr);
      height: 100vh;
    }
    main {
      min-height: 0;
      background: var(--surface);
      overflow: hidden;
    }
    .failure {
      grid-column: 1 / -1;
      display: grid;
      align-content: center;
      justify-items: center;
      gap: 8px;
      padding: 24px;
      text-align: center;
    }
    .failure p {
      max-width: 520px;
      color: var(--ink-soft);
      overflow-wrap: anywhere;
    }
  `,
})
export class App {
  protected readonly failure = inject(Startup).failure;

  constructor() {
    const router = inject(Router);
    void inject(Backend).onOpenView((view) => void router.navigate(['/prs', view]));
  }
}
