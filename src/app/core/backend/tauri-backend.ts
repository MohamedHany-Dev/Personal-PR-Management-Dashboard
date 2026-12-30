import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import {
  AccessibleRepositories,
  Activity,
  AvatarImage,
  Connection,
  Label,
  LabelInput,
  MonitoredRepository,
  PastPullRequest,
  Priority,
  PullRequest,
  RepositorySelection,
  Settings,
  SyncStatus,
  TokenPage,
  WidgetView,
} from '../models';
import { Backend } from './backend';

/** Talks to the Rust side of the desktop app. */
export class TauriBackend extends Backend {
  connection = () => invoke<Connection>('get_connection');
  connect = (token: string) => invoke<Connection>('connect_github', { token });
  disconnect = () => invoke<Connection>('disconnect_github');
  openTokenPage = (page: TokenPage) => invoke<void>('open_token_page', { page });

  accessibleRepositories = () => invoke<AccessibleRepositories>('list_accessible_repositories');
  monitoredRepositories = () => invoke<MonitoredRepository[]>('list_monitored_repositories');
  setRepositoriesMonitored = (repositories: RepositorySelection[], monitored: boolean) =>
    invoke<void>('set_repositories_monitored', { repositories, monitored });

  pullRequests = () => invoke<PullRequest[]>('list_pull_requests');
  avatars = () => invoke<AvatarImage[]>('list_avatars');
  recentActivity = () => invoke<Activity[]>('list_recent_activity');
  history = () => invoke<PastPullRequest[]>('list_history');
  openPullRequest = (id: number) => invoke<void>('open_pull_request', { id });

  setPriority = (id: number, priority: Priority) => invoke<void>('set_priority', { id, priority });
  setNotes = (id: number, notes: string) => invoke<void>('set_notes', { id, notes });
  setBlocked = (id: number, reason: string | null) => invoke<void>('set_blocked', { id, reason });
  setFollowUp = (id: number, at: string | null) => invoke<void>('set_follow_up', { id, at });
  setLabels = (id: number, labelIds: number[]) => invoke<void>('set_pull_request_labels', { id, labelIds });

  labels = () => invoke<Label[]>('list_labels');
  createLabel = (input: LabelInput) => invoke<Label>('create_label', { input });
  updateLabel = (id: number, input: LabelInput) => invoke<Label>('update_label', { id, input });
  deleteLabel = (id: number) => invoke<void>('delete_label', { id });

  syncStatus = () => invoke<SyncStatus>('get_sync_status');
  syncNow = () => invoke<void>('sync_now');
  onSyncStatus = async (listener: (status: SyncStatus) => void) => {
    await listen<SyncStatus>('sync-status', (event) => listener(event.payload));
  };

  settings = () => invoke<Settings>('get_settings');
  updateSettings = (settings: Settings) => invoke<void>('update_settings', { settings });

  openMainWindow = (view: WidgetView | null) => invoke<void>('open_main_window', { view });
  closeWidget = () => invoke<void>('close_widget');
  dragWidget = () => invoke<void>('drag_widget');
  onOpenView = async (listener: (view: WidgetView) => void) => {
    await listen<WidgetView>('open-view', (event) => listener(event.payload));
  };
}
