import 'server-only';

import { readLibraryEnabled } from './switch';

/** Read on each call, so a new Cloud Run revision applies a change with no rebuild. */
export const libraryEnabled = (): boolean => readLibraryEnabled(process.env.LIBRARY_ENABLED);
