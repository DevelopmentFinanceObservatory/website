'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import { useId, useState } from 'react';

import styles from './WidgetChips.module.scss';
import type { CardView } from '../canvas/layout';
import type { TurnWidget } from '../hooks/useChat';

import Icon from '@/components/atoms/Icon/Icon';
import type { Widget } from '@/lib/chat/widgets';
import { cardsSummary, removableIds, type TurnCardRow } from '@/lib/studio/turnCards';
import { widgetTitle } from '@/lib/studio/widgetTitle';

export type GatherAction = {
    can: (ids: string[]) => boolean;
    run: (ids: string[]) => void;
    undoable: (ids: string[]) => boolean;
    undo: () => void;
};

type WidgetChipsProps = {
    widgets: TurnWidget[];
    titles: Record<string, string>;
    views: Record<string, CardView>;
    onCanvas: (id: string) => boolean;
    onGo: (id: string) => void;
    onAdd: (id: string) => void;
    onRemove: (id: string) => void;
    readOnly?: boolean;
    gather?: GatherAction;
};

export type CardIcon = 'chart-bar' | 'chart-line' | 'chart-table';

export const iconOf = (widget: Widget, view?: CardView): CardIcon => {
    if (view) {
        return view;
    }

    if (widget.kind === 'table') {
        return 'chart-table';
    }

    if (widget.kind === 'chart' && widget.chartType === 'line') {
        return 'chart-line';
    }

    return 'chart-bar';
};

type GroupIcon = CardIcon | 'menu';

type RowActions = Pick<WidgetChipsProps, 'onGo' | 'onAdd' | 'onRemove' | 'readOnly'>;

const CardRow = ({ row, onGo, onAdd, onRemove, readOnly }: { row: TurnCardRow } & RowActions) => (
    <>
        <button
            type="button"
            className={styles.title}
            onClick={() => onGo(row.id)}
            disabled={!row.added}
            title={row.title}
        >
            {row.title}
        </button>
        {readOnly ? null : row.added ? (
            <button
                type="button"
                className={classNames(styles.iconBtn, styles.remove, styles.onHover)}
                onClick={() => onRemove(row.id)}
                aria-label={`Remove “${row.title}” from the canvas`}
                title="Remove from the canvas"
            >
                <Icon name="remove" className={styles.removeIcon} />
            </button>
        ) : (
            <button
                type="button"
                className={styles.add}
                onClick={() => onAdd(row.id)}
                aria-label={`Add “${row.title}” back to the canvas`}
            >
                <span className={styles.plus} aria-hidden>
                    +
                </span>
                Add
            </button>
        )}
    </>
);

// Mounted with the open menu, so `can` reads the board as it is then.
const GatherItem = ({ ids, gather }: { ids: string[]; gather: GatherAction }) => {
    const undo = gather.undoable(ids);

    return (
        <DropdownMenu.Item
            asChild
            disabled={!undo && !gather.can(ids)}
            onSelect={() => (undo ? gather.undo() : gather.run(ids))}
        >
            <button type="button" className={classNames(styles.menuRow, styles.menuRowPlain)}>
                <Icon name="canvas" className={styles.menuIcon} />
                <span className={styles.menuLabel}>{undo ? 'Undo' : 'Gather on the canvas'}</span>
            </button>
        </DropdownMenu.Item>
    );
};

const GroupMenu = ({
    ids,
    onRemove,
    gather,
}: {
    ids: string[];
    onRemove: (id: string) => void;
    gather?: GatherAction;
}) => (
    <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
            <button
                type="button"
                className={classNames(styles.iconBtn, styles.onHover)}
                aria-label="Card actions"
            >
                <Icon name="kebab" className={styles.kebabIcon} />
            </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
            <DropdownMenu.Content
                className={styles.menu}
                side="bottom"
                align="end"
                sideOffset={4}
                collisionPadding={10}
                onCloseAutoFocus={(event) => event.preventDefault()}
            >
                {gather && ids.length > 1 && <GatherItem ids={ids} gather={gather} />}
                <DropdownMenu.Item asChild onSelect={() => ids.forEach(onRemove)}>
                    <button type="button" className={styles.menuRow}>
                        <Icon name="remove" className={styles.menuIcon} />
                        <span className={styles.menuLabel}>
                            Remove all {ids.length} from the canvas
                        </span>
                    </button>
                </DropdownMenu.Item>
            </DropdownMenu.Content>
        </DropdownMenu.Portal>
    </DropdownMenu.Root>
);

const CardGroup = ({
    rows,
    icon,
    gather,
    ...actions
}: { rows: TurnCardRow[]; icon: GroupIcon; gather?: GatherAction } & RowActions) => {
    const [open, setOpen] = useState(false);
    const listId = useId();
    const removable = removableIds(rows);

    return (
        <div className={classNames(styles.chips, open && styles.chipOpen)}>
            <div className={styles.head}>
                <Icon name={icon} className={styles.kindIcon} />
                <button
                    type="button"
                    className={styles.summary}
                    onClick={() => setOpen((prev) => !prev)}
                    aria-expanded={open}
                    aria-controls={listId}
                >
                    {cardsSummary(rows)}
                </button>
                {!actions.readOnly && removable.length > 0 && (
                    <GroupMenu ids={removable} onRemove={actions.onRemove} gather={gather} />
                )}
                {/* The summary is the keyboard's way in, so the chevron stays out of the tab order. */}
                <button
                    type="button"
                    className={styles.toggle}
                    onClick={() => setOpen((prev) => !prev)}
                    tabIndex={-1}
                    aria-hidden
                >
                    <Icon name="chevron-down" className={styles.chevron} />
                </button>
            </div>
            <div className={styles.list} id={listId} inert={!open}>
                <ul>
                    {rows.map((row) => (
                        <li
                            key={row.id}
                            className={classNames(styles.item, !row.added && styles.off)}
                        >
                            <CardRow row={row} {...actions} />
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
};

const WidgetChips = ({
    widgets,
    titles,
    views,
    onCanvas,
    gather,
    ...actions
}: WidgetChipsProps) => {
    const rows = widgets.map((widget) => ({
        id: widget.id,
        title: titles[widget.id] ?? widgetTitle(widget),
        added: onCanvas(widget.id),
    }));
    const [first] = widgets;
    const [single, ...rest] = rows;

    if (!first || !single) {
        return null;
    }

    const kinds = new Set(widgets.map((widget) => iconOf(widget, views[widget.id])));
    const icon: GroupIcon = kinds.size > 1 ? 'menu' : iconOf(first, views[first.id]);

    if (rest.length > 0) {
        return <CardGroup rows={rows} icon={icon} gather={gather} {...actions} />;
    }

    return (
        <div className={classNames(styles.chips, styles.single, !single.added && styles.off)}>
            <Icon name={icon} className={styles.kindIcon} />
            <CardRow row={single} {...actions} />
        </div>
    );
};

export default WidgetChips;
