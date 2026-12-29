import { Provider } from '@angular/core';

import { Backend } from './backend';
import { TauriBackend } from './tauri-backend';

/** The demo build replaces this file with backend.provider.demo.ts. */
export const BACKEND: Provider = { provide: Backend, useClass: TauriBackend };
