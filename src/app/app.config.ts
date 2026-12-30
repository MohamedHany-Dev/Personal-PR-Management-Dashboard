import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';

import { routes } from './app.routes';
import { BACKEND } from './core/backend/backend.provider';
import { Startup } from './core/startup';

export const widgetConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners(), BACKEND, provideAppInitializer(() => inject(Startup).run())],
};

export const appConfig: ApplicationConfig = {
  providers: [...widgetConfig.providers, provideRouter(routes, withComponentInputBinding())],
};
