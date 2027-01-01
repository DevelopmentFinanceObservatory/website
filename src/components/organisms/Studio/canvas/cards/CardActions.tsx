'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import classNames from 'classnames';
import {
    type RefObject,
    type SyntheticEvent,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import styles from './CardActions.module.scss';
import type { CardExtras } from './types';
import chatStyles from '../../workspace/ChatPanel.module.scss';
import UnitChoice from '../../workspace/UnitChoice';

import Icon, { type IconProps } from '@/components/atoms/Icon/Icon';
import { useIsPhone } from '@/hooks/useMediaQuery';
import type { UnitChoice as Unit, UnitOffer } from '@/lib/studio/wire';

const PinButton = ({ pinned, onPin }: Pick<CardExtras, 'pinned' | 'onPin'>) => (
    <button
        type="button"
        className={classNames(styles.pinBtn, pinned && styles.pinActive)}
        aria-label={pinned ? 'Unpin card' : 'Pin card'}
        aria-pressed={pinned}
        onClick={onPin}
    >
        <Icon name="pin" className={styles.actionIcon} />
    </button>
);

// The download control is on the card, since readers did not find it in the ⋮ menu. It offers the
// card's data and its image, and a card with neither has no button.
const DownloadMenu = ({
    onDownload,
    onDownloadImage,
    onMenuOpenChange,
}: Pick<CardExtras, 'onDownload' | 'onDownloadImage' | 'onMenuOpenChange'>) =>
    !onDownload && !onDownloadImage ? null : (
        <DropdownMenu.Root modal={false} onOpenChange={onMenuOpenChange}>
            <DropdownMenu.Trigger asChild>
                <button type="button" className={styles.menuBtn} aria-label="Download">
                    <Icon name="download" className={styles.actionIcon} />
                </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    className={styles.cardMenu}
                    side="bottom"
                    align="end"
                    sideOffset={4}
                    collisionPadding={16}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                >
                    <div className={styles.cardMenuSection}>
                        {onDownload && (
                            <MenuRow icon="download" onSelect={onDownload}>
                                Download Data
                            </MenuRow>
                        )}
                        {onDownloadImage && (
                            <MenuRow icon="download" onSelect={onDownloadImage}>
                                Download Image
                            </MenuRow>
                        )}
                    </div>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );

// The ⋮ card menu. Change unit opens its panel once the menu has gone: opened from the row's
// select, the panel would mount while the menu still has focus, and close as the focus went back to
// the menu. The menu's close-focus event comes after its content has unmounted.
const CardMenu = ({
    onOpenUnit,
    unitHeld,
    pinned,
    view,
    viewChoices,
    onPin,
    onRemove,
    onAsk,
    onInfo,
    onShare,
    onEdit,
    editLabel,
    note,
    onNote,
    onRemoveNote,
    onView,
    onViewPlan,
    onMenuOpenChange,
    menuFit,
    move,
}: CardExtras & { onOpenUnit: (() => void) | null }) => {
    const unitAfterClose = useRef(false);
    // After a move the menu hands focus back to its button, so that the keyboard can open it again
    // and step the card on.
    const moved = useRef(false);
    const triggerRef = useRef<HTMLButtonElement>(null);

    return (
        <DropdownMenu.Root modal={false} onOpenChange={onMenuOpenChange}>
            <DropdownMenu.Trigger asChild>
                <button
                    ref={triggerRef}
                    type="button"
                    className={styles.menuBtn}
                    aria-label="Card menu"
                >
                    <Icon name="kebab" className={styles.actionIcon} />
                </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    className={classNames(styles.cardMenu, menuFit && styles.cardMenuFit)}
                    side="right"
                    align="start"
                    sideOffset={4}
                    collisionPadding={16}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();

                        if (unitAfterClose.current) {
                            unitAfterClose.current = false;
                            onOpenUnit?.();
                        }

                        if (moved.current) {
                            moved.current = false;
                            triggerRef.current?.focus({ preventScroll: true });
                        }
                    }}
                >
                    <div className={styles.cardMenuSection}>
                        {onViewPlan && (
                            <MenuRow icon="list" onSelect={onViewPlan}>
                                View Research Plan
                            </MenuRow>
                        )}
                        {/* In the menu too, since the attribution line reads as a caption rather
                            than a control. */}
                        {onInfo && (
                            <MenuRow icon="info" onSelect={onInfo}>
                                More Info
                            </MenuRow>
                        )}
                        <MenuRow icon="pin" onSelect={onPin}>
                            {pinned ? 'Unpin from Canvas' : 'Pin to Canvas'}
                        </MenuRow>
                        {onShare && (
                            <MenuRow icon="share" onSelect={onShare}>
                                Share
                            </MenuRow>
                        )}
                        <MenuRow icon="ask" onSelect={onAsk}>
                            Ask follow up
                        </MenuRow>
                        {onOpenUnit && (
                            <MenuRow
                                icon="unit"
                                held={unitHeld}
                                onSelect={() => {
                                    unitAfterClose.current = true;
                                }}
                            >
                                Change unit
                            </MenuRow>
                        )}
                        <MenuRow icon="edit" onSelect={onEdit}>
                            {editLabel}
                        </MenuRow>
                        {onNote && (
                            <MenuRow icon="note" onSelect={onNote}>
                                {note ? 'Edit Note' : 'Add Note'}
                            </MenuRow>
                        )}
                        {note && onRemoveNote && (
                            <MenuRow icon="note-remove" onSelect={onRemoveNote}>
                                Remove Note
                            </MenuRow>
                        )}
                    </div>
                    {viewChoices.length > 0 && (
                        <div className={classNames(styles.cardMenuSection, styles.cardMenuTypes)}>
                            {viewChoices.map((type) => (
                                <DropdownMenu.Item key={type} asChild onSelect={() => onView(type)}>
                                    <button
                                        type="button"
                                        aria-label={`View as ${type.replace('chart-', '')}`}
                                        className={classNames(
                                            styles.cardMenuType,
                                            type === view && styles.cardMenuTypeActive,
                                        )}
                                    >
                                        <Icon name={type} className={styles.cardMenuIcon} />
                                    </button>
                                </DropdownMenu.Item>
                            ))}
                        </div>
                    )}
                    <div className={styles.cardMenuSection}>
                        {move && (
                            <>
                                <MenuRow
                                    icon="reorder"
                                    disabled={!move.earlier}
                                    onSelect={() => {
                                        moved.current = true;
                                        move.earlier?.();
                                    }}
                                >
                                    Move earlier
                                </MenuRow>
                                <MenuRow
                                    icon="reorder"
                                    disabled={!move.later}
                                    onSelect={() => {
                                        moved.current = true;
                                        move.later?.();
                                    }}
                                >
                                    Move later
                                </MenuRow>
                            </>
                        )}
                        <MenuRow icon="remove" onSelect={onRemove} danger>
                            Remove
                        </MenuRow>
                    </div>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    );
};

// A `held` row says why under its label and does nothing when chosen. It stays focusable, so that
// the reason is read with it.
const MenuRow = ({
    icon,
    onSelect,
    danger,
    held,
    disabled,
    children,
}: {
    icon: IconProps['name'];
    onSelect: () => void;
    danger?: boolean;
    held?: string | null;
    disabled?: boolean;
    children: React.ReactNode;
}) => (
    <DropdownMenu.Item
        asChild
        disabled={disabled}
        onSelect={(event) => {
            if (held) {
                event.preventDefault();

                return;
            }

            onSelect();
        }}
    >
        <button
            type="button"
            className={classNames(
                styles.cardMenuRow,
                danger && styles.cardMenuDanger,
                held && styles.cardMenuHeld,
            )}
            aria-disabled={held ? true : undefined}
        >
            <Icon
                name={icon}
                className={classNames(
                    styles.cardMenuIcon,
                    icon === 'info' && styles.cardMenuIconTight,
                )}
            />
            <span className={styles.cardMenuLabel}>
                {children}
                {held && <span className={styles.cardMenuReason}>{held}</span>}
            </span>
        </button>
    </DropdownMenu.Item>
);

// The press events a portalled panel would otherwise hand up the React tree to the card (its drag)
// and the board (its pan and its click ripple).
const keepPress = (event: SyntheticEvent) => event.stopPropagation();

const UnitPanel = ({
    actionsRef,
    offer,
    onSend,
    onClose,
}: {
    actionsRef: RefObject<HTMLDivElement | null>;
    offer: UnitOffer;
    onSend: (unit: Unit) => void;
    onClose: () => void;
}) => {
    const isPhone = useIsPhone();
    const anchor = useMemo(
        () => ({
            current: {
                getBoundingClientRect: () => {
                    const actions = actionsRef.current;
                    const card = actions?.closest('[data-card-box]');

                    return (
                        (isPhone ? actions : (card ?? actions))?.getBoundingClientRect() ??
                        new DOMRect()
                    );
                },
            },
        }),
        [actionsRef, isPhone],
    );

    // A scroll of anything holding the card moves the card from under the panel. Scroll events do
    // not bubble, so they are heard at capture. The chat's scrolling leaves the panel open.
    useEffect(() => {
        const close = (event: Event) => {
            const actions = actionsRef.current;

            if (
                event.target === document ||
                (event.target instanceof Node && actions && event.target.contains(actions))
            ) {
                onClose();
            }
        };

        document.addEventListener('scroll', close, { capture: true, passive: true });

        return () => document.removeEventListener('scroll', close, { capture: true });
    }, [actionsRef, onClose]);

    return (
        <>
            <Popover.Anchor virtualRef={anchor} />
            <Popover.Portal>
                <Popover.Content
                    className={classNames(chatStyles.picker, styles.unitPanel)}
                    side={isPhone ? 'bottom' : 'right'}
                    align={isPhone ? 'end' : 'start'}
                    sideOffset={isPhone ? 4 : -4}
                    alignOffset={isPhone ? 0 : 14}
                    collisionPadding={16}
                    aria-label="Change unit"
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        actionsRef.current
                            ?.querySelector<HTMLElement>('[aria-label="Card menu"]')
                            ?.focus({ preventScroll: true });
                    }}
                    onPointerDown={keepPress}
                    onPointerMove={keepPress}
                    onPointerUp={keepPress}
                    onClick={keepPress}
                >
                    <div className={chatStyles.pickerHead}>
                        <p className={chatStyles.pickerQuestion}>
                            Which unit should this card use?
                        </p>
                    </div>
                    <UnitChoice offer={offer} onSend={onSend} sendDisabledUntilChanged />
                </Popover.Content>
            </Popover.Portal>
        </>
    );
};

const CardActions = (extras: CardExtras) => {
    const [unitOpen, setUnitOpen] = useState(false);
    const actionsRef = useRef<HTMLDivElement>(null);
    const { unitOffer, onChangeUnit, unitHeld } = extras;
    const unit = unitOffer && onChangeUnit ? { offer: unitOffer, send: onChangeUnit } : null;
    // A panel open when changes become held closes, since its Send would send nothing.
    if (unitOpen && unitHeld) setUnitOpen(false);
    const closeUnit = useCallback(() => setUnitOpen(false), []);

    if (extras.readOnly) {
        return null;
    }

    return (
        <Popover.Root open={unitOpen && !!unit} onOpenChange={setUnitOpen}>
            {/* Out of the card's picture (`lib/studio/cardImage`): these controls belong to the
                canvas, not to the card's content. */}
            <div ref={actionsRef} className={styles.cardActions} data-no-export="">
                <DownloadMenu
                    onDownload={extras.onDownload}
                    onDownloadImage={extras.onDownloadImage}
                    onMenuOpenChange={extras.onMenuOpenChange}
                />
                <PinButton pinned={extras.pinned} onPin={extras.onPin} />
                <CardMenu {...extras} onOpenUnit={unit ? () => setUnitOpen(true) : null} />
            </div>
            {unit && unitOpen && (
                <UnitPanel
                    actionsRef={actionsRef}
                    offer={unit.offer}
                    onSend={(picked) => {
                        setUnitOpen(false);
                        unit.send(picked);
                    }}
                    onClose={closeUnit}
                />
            )}
        </Popover.Root>
    );
};

export default CardActions;
