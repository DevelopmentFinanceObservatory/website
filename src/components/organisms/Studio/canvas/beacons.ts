import type { BoardView } from './board';
import { type CardView, clamp, effectiveKind, type Slots } from './layout';

import type { Widget } from '@/lib/chat/widgets';

/**
 * Off-screen beacons. Every card above or below the current view gets an
 * arrow pinned to the view's top or bottom edge, pointing at it (title +
 * distance in cells), so nothing parked far away ever gets lost. The sheet
 * is as wide as the view, so a card is only ever out of view vertically.
 * Neighbours along an edge within a pill's footprint merge into a stacked
 * cluster. All coordinates are VIEW-space, since the pills live in a sticky
 * layer and panning never moves them.
 */

// Beacons hug the VISIBLE canvas edge at this constant distance, identical
// on both edges. (The canvas bottom runs past the viewport; the measured
// overhang is subtracted so "visible edge" really means visible.)
const BEACON_PAD = 4;
// Pins closer than this to a side bloom their hover panel inward from that
// side instead of centred (so it never clips outside the canvas).
const BEACON_CORNER = 140;
// Per-edge clustering span (collapsed beacons are small circles, so tight).
const EDGE_SPAN = 40;

export type BeaconEdge = 'top' | 'bottom';

type RawBeacon = {
    id: string;
    title: string;
    // Card centre in view space (drives the distance) and board space
    // (drives the click-to-fly scroll).
    cxV: number;
    cyV: number;
    cx: number;
    cy: number;
    edge: BeaconEdge;
    // Position along the edge (the pill's free coordinate).
    pos: number;
};

export type BeaconItem = {
    id: string;
    title: string;
    cx: number;
    cy: number;
    cells: number;
};

export type Beacon = {
    key: string;
    edge: BeaconEdge;
    align: 'start' | 'center' | 'end';
    items: BeaconItem[];
    x: number;
    y: number;
    translate: string;
    // Group centroid in board coords — the whole-beacon click target.
    cx: number;
    cy: number;
};

type ComputeArgs = {
    slots: Slots;
    view: BoardView;
    origin: { x: number; y: number };
    CELL: number;
    f: number;
    // An active card-type filter narrows the beacons too — they only point
    // at what's currently in focus.
    dimKind?: Widget['kind'];
    views: Record<string, CardView>;
    titleOf: (widget: Widget) => string;
};

export const computeBeacons = ({
    slots,
    view,
    origin,
    CELL,
    f,
    dimKind,
    views,
    titleOf,
}: ComputeArgs): Beacon[] => {
    const viewW = view.width;
    const viewH = view.height;

    if (!viewW) {
        return [];
    }

    const raw: RawBeacon[] = Object.entries(slots)
        .filter(
            ([, slot]) =>
                !slot.leaving &&
                (!dimKind || effectiveKind(slot.widget, views[slot.widget.id]) === dimKind),
        )
        .flatMap(([id, slot]) => {
            const cardLeft = origin.x + slot.col * CELL - view.left;
            const cardTop = origin.y + slot.row * CELL - view.top;
            const cardRight = cardLeft + slot.w * CELL;
            const cardBottom = cardTop + slot.h * CELL;
            const onScreen = cardTop < viewH && cardBottom > 0;

            if (onScreen) {
                return [];
            }

            const cxV = (cardLeft + cardRight) / 2;
            const cyV = (cardTop + cardBottom) / 2;
            const edge: BeaconEdge = cardBottom <= 0 ? 'top' : 'bottom';
            // Kept clear of the corners.
            const pos = clamp(cxV, 20, viewW - 20);

            return [
                {
                    id,
                    title: titleOf(slot.widget),
                    cxV,
                    cyV,
                    cx: cxV + view.left,
                    cy: cyV + view.top,
                    edge,
                    pos,
                },
            ];
        });

    const span = EDGE_SPAN * f;
    const pad = BEACON_PAD * f;
    const corner = BEACON_CORNER * f;

    return (['top', 'bottom'] as const).flatMap((edge) => {
        const along = raw.filter((item) => item.edge === edge).sort((a, b) => a.pos - b.pos);
        const groups: RawBeacon[][] = [];

        for (const item of along) {
            const last = groups[groups.length - 1];

            if (last && item.pos - last[last.length - 1]!.pos < span) {
                last.push(item);
            } else {
                groups.push([item]);
            }
        }

        const pinY = edge === 'top' ? pad : viewH - pad - view.overhang;

        return groups.map((group): Beacon => {
            const pinX = group.reduce((sum, item) => sum + item.pos, 0) / group.length;
            const items: BeaconItem[] = group
                .map((item) => ({
                    id: item.id,
                    title: item.title,
                    cx: item.cx,
                    cy: item.cy,
                    cells: Math.max(1, Math.round(Math.abs(item.cyV - pinY) / CELL)),
                }))
                .sort((a, b) => a.cells - b.cells);
            // Pins near a side bloom their panel inward from it so it never
            // pokes outside the canvas.
            const align = pinX < corner ? 'start' : pinX > viewW - corner ? 'end' : 'center';

            return {
                key: items[0]!.id,
                edge,
                align,
                items,
                x: pinX,
                y: pinY,
                translate: edge === 'top' ? '-50% 0%' : '-50% -100%',
                cx: group.reduce((sum, item) => sum + item.cx, 0) / group.length,
                cy: group.reduce((sum, item) => sum + item.cy, 0) / group.length,
            };
        });
    });
};
