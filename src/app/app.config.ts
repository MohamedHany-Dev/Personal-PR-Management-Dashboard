import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';

import { routes } from './app.routes';
import { BACKEND } from './core/backend/backend.provider';
import { Startup } from './core/startup';
import { AvatarStore } from './core/stores/avatars.store';
import { HistoryStore } from './core/stores/history.store';

export const widgetConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners(), BACKEND, provideAppInitializer(() => inject(Startup).run())],
};

export const appConfig: ApplicationConfig = {
  providers: [
    ...widgetConfig.providers,
    provideAppInitializer(() => inject(AvatarStore).start()),
    provideAppInitializer(() => inject(HistoryStore).start()),
    provideRouter(routes, withComponentInputBinding()),
  ],
};
