import classNames from 'classnames';
import { useEffect, useState } from 'react';

import styles from './BeaconLayer.module.scss';
import type { Beacon, BeaconEdge } from './beacons';

const Arrow = ({ edge }: { edge: BeaconEdge }) => (
    <svg
        className={styles.beaconArrow}
        style={{ rotate: edge === 'top' ? '-90deg' : '90deg' }}
        viewBox="0 0 10 10"
        aria-hidden="true"
    >
        <path d="M1.5 5h7M5.5 2 8.5 5l-3 3" />
    </svg>
);

const EDGE_CLASS = {
    top: styles.beaconTop,
    bottom: styles.beaconBottom,
};

/** Beacons are positioned in view space, so scrolling never moves them. A finger has no hover, so
 *  its first tap opens the list, a row's tap flies to the card, and a tap anywhere else closes
 *  it. */
const BeaconLayer = ({
    beacons,
    onFly,
    clearPrompt = false,
}: {
    beacons: Beacon[];
    onFly: (cy: number) => void;
    clearPrompt?: boolean;
}) => {
    const [openKey, setOpenKey] = useState<string | null>(null);

    useEffect(() => {
        if (!openKey) {
            return;
        }

        const close = (event: PointerEvent) => {
            if (!(event.target as HTMLElement).closest('[data-beacon]')) {
                setOpenKey(null);
            }
        };

        document.addEventListener('pointerdown', close, { capture: true });

        return () => document.removeEventListener('pointerdown', close, { capture: true });
    }, [openKey]);

    return (
        <div className={classNames(styles.beaconLayer, clearPrompt && styles.beaconLayerPrompt)}>
            {beacons.map((beacon) => (
                <div
                    key={beacon.key}
                    data-beacon=""
                    className={classNames(
                        styles.beacon,
                        EDGE_CLASS[beacon.edge],
                        beacon.align === 'start' && styles.beaconStart,
                        beacon.align === 'end' && styles.beaconEnd,
                        openKey === beacon.key && styles.beaconOpen,
                    )}
                    style={{ left: beacon.x, top: beacon.y, translate: beacon.translate }}
                    // The pointer must not reach the board: a press on any part of a beacon is a
                    // click, not the start of a pan.
                    onPointerDown={(event) => event.stopPropagation()}
                    // Decided per pointer, since a finger on a hybrid device is still a finger: a
                    // touch opens the list first, and a mouse click flies straight away.
                    onPointerUp={(event) => {
                        if ((event.target as HTMLElement).closest('button')) {
                            return;
                        }

                        if (event.pointerType === 'touch' && openKey !== beacon.key) {
                            setOpenKey(beacon.key);

                            return;
                        }

                        setOpenKey(null);
                        onFly(beacon.cy);
                    }}
                >
                    <span className={styles.beaconBadge}>
                        <Arrow edge={beacon.edge} />
                        {beacon.items.length > 1 && (
                            <span className={styles.beaconCount}>{beacon.items.length}</span>
                        )}
                    </span>
                    <div className={styles.beaconPanel}>
                        {beacon.items.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                className={styles.beaconRow}
                                onPointerUp={(event) => {
                                    event.stopPropagation();
                                    setOpenKey(null);
                                    onFly(item.cy);
                                }}
                            >
                                <Arrow edge={beacon.edge} />
                                <span className={styles.beaconTitle}>{item.title}</span>
                            </button>
                        ))}
                    </div>
                </div>
            ))}
        </div>
    );
};

export default BeaconLayer;
