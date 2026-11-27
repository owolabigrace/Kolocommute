import { config } from '@/lib/config';
import { liveApi } from './live';
import { mockBackend } from './mock';
import type { Api } from './types';

export const api: Api = config.apiMode === 'live' ? liveApi : mockBackend;
export { mockBackend };
export * from './types';
