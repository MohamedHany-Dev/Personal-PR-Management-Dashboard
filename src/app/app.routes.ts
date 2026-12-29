import { Routes } from '@angular/router';

import { DashboardPage } from './features/dashboard/dashboard.page';
import { PullRequestsPage } from './features/pull-requests/pull-requests.page';
import { SettingsPage } from './features/settings/settings.page';

export const routes: Routes = [
  { path: 'dashboard', component: DashboardPage },
  { path: 'prs/:view', component: PullRequestsPage },
  { path: 'people/:login', component: PullRequestsPage },
  { path: 'settings', component: SettingsPage },
  { path: '**', redirectTo: 'dashboard' },
];
