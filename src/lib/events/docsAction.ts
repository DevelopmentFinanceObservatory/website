// No db, server-only or path-alias imports, so db/event-export.ts imports it directly.

import type { DocsAssistant } from '../docs/layout/openIn.ts';

export type DocsAction =
    | { action: 'copy_page' }
    | { action: 'copy_address'; label: string }
    | { action: 'open_assistant'; assistant: DocsAssistant['name'] }
    | { action: 'view_markdown' }
    | { action: 'rss' };
