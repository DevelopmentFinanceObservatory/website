import type { Widget } from '../chat/widgets.ts';

export const widgetTitle = (widget: Widget): string =>
    widget.kind === 'key_number' ? widget.label : widget.title;
