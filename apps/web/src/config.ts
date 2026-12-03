import type { HubConfig } from '@aihub/shared';
import raw from '../../../aihub.config.json';

/** Projects and agents come from aihub.config.json at the repo root (bundled at build time). */
export const CONFIG = raw as HubConfig;
