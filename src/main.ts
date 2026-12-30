import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig, widgetConfig } from './app/app.config';
import { Widget } from './app/widget/widget';

/** Both windows load the same page. The address says which one this is. */
const started =
  location.pathname === '/widget' ? bootstrapApplication(Widget, widgetConfig) : bootstrapApplication(App, appConfig);

started.catch((err) => console.error(err));
