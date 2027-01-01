'use client';

import classNames from 'classnames';
import { Fragment, useEffect, useRef, useState, type RefObject } from 'react';

import styles from './PlanLedger.module.scss';
import UnitChoice from './UnitChoice';

import {
    canSwitch,
    isActiveOption,
    isSelectable,
    ledgerSections,
    stepCount,
    switchPendingText,
    switchReply,
    unitFromOptionId,
    unitOptionId,
    yearsText,
    type PlanChoiceView,
    type PlanNotice,
    type PlanState,
    type PlanView,
} from '@/lib/studio/plan';

type Switch = (choiceId: string, optionId: string) => void;

export const PlanMeta = ({ view, approved }: { view: PlanView; approved?: boolean }) => (
    <p className={styles.meta}>
        <span>Research plan{view.version > 1 ? ` v${view.version}` : ''}</span>
        <span className={styles.sep}>/</span>
        <span>{stepCount(view.steps.length)}</span>
        {approved && <span className={styles.badge}>Approved</span>}
    </p>
);

export const PlanCaveats = ({
    caveats,
    className,
    headClassName,
}: {
    caveats: string[];
    className?: string;
    headClassName?: string;
}) =>
    caveats.length > 0 && (
        <div className={className}>
            <p className={headClassName ?? styles.caveatsHead}>Keep in mind</p>
            <ul className={styles.caveatList}>
                {caveats.map((caveat, index) => (
                    // Caveats are sentences with no id, and two may read alike.
                    <li key={index}>{caveat}</li>
                ))}
            </ul>
        </div>
    );

const useWaited = (notice: PlanNotice | null): boolean => {
    const retryAt = notice?.retryAt ?? null;
    const [waited, setWaited] = useState<PlanNotice | null>(null);

    useEffect(() => {
        if (retryAt === null) {
            return;
        }

        const timer = setTimeout(() => setWaited(notice), Math.max(0, retryAt - Date.now()));

        return () => clearTimeout(timer);
    }, [notice, retryAt]);

    return retryAt === null || waited === notice;
};

/**
 * The live region stays mounted while empty, so a screen reader announces a notice when it arrives.
 */
const NoticeRegion = ({ notice, onRetry }: { notice: PlanNotice | null; onRetry?: () => void }) => (
    <div className={styles.live} role="status">
        {notice && (
            <div className={classNames(styles.notice, notice.quiet && styles.noticeQuiet)}>
                <p className={styles.noticeText}>
                    {notice.lead && <span className={styles.noticeLead}>{notice.lead}</span>}
                    {notice.text}
                </p>
                {onRetry && (
                    <button type="button" className={styles.retry} onClick={onRetry}>
                        Try again
                    </button>
                )}
            </div>
        )}
    </div>
);

/**
 * While a switch is in flight the options ignore clicks but keep focus (`aria-disabled`). When the
 * switch's plan arrives and the focused option is gone, focus moves to "Change".
 */
const ChoiceRow = ({
    choice,
    plan,
    open,
    reasons,
    refocus,
    onToggle,
    onSwitch,
}: {
    choice: PlanChoiceView;
    plan: PlanState | null;
    open: boolean;
    reasons: boolean;
    refocus: RefObject<boolean>;
    onToggle: () => void;
    onSwitch?: Switch;
}) => {
    const changeRef = useRef<HTMLButtonElement>(null);
    const decision = choice.decision;
    const choiceId = decision?.choice_id;
    const switchable = !!(plan && onSwitch && decision && choiceId && canSwitch(plan));
    const busy = !!plan?.switching;
    const pending = plan?.switching?.choiceId === choiceId ? plan?.switching?.optionId : null;
    const notice = plan?.notice?.choiceId && plan.notice.choiceId === choiceId ? plan.notice : null;
    const failedOption = notice?.optionId;
    const waited = useWaited(notice);
    const retry =
        notice?.retryable &&
        waited &&
        !busy &&
        choiceId &&
        failedOption &&
        plan &&
        onSwitch &&
        switchReply(plan, choiceId, failedOption)
            ? () => onSwitch(choiceId, failedOption)
            : undefined;

    useEffect(() => {
        const active = document.activeElement;

        if (
            refocus.current &&
            plan?.switched === choiceId &&
            (!active || active === document.body)
        ) {
            changeRef.current?.focus();
        }
    }, [refocus, plan, choiceId]);

    return (
        <div className={styles.row}>
            <span className={styles.name}>{choice.name}</span>
            <span className={styles.value}>
                {choice.value}
                {choice.changedFrom && <span className={styles.changed}>Changed</span>}
            </span>
            {switchable && (
                <button
                    ref={changeRef}
                    type="button"
                    className={styles.change}
                    aria-expanded={open}
                    aria-label={open ? `Done changing ${choice.name}` : `Change ${choice.name}`}
                    disabled={busy && !pending}
                    onClick={onToggle}
                >
                    {open ? 'Done' : 'Change'}
                </button>
            )}
            {choice.changedFrom && (
                <span className={styles.was}>
                    Changed from {choice.changedFrom}.
                    {choice.changedReason && ` ${choice.changedReason}`}
                </span>
            )}
            {reasons && choice.reason && <span className={styles.why}>{choice.reason}</span>}
            {switchable && open && choiceId && decision?.unit && (
                <div className={styles.unit}>
                    <UnitChoice
                        key={unitOptionId(decision.unit.start)}
                        offer={decision.unit}
                        // Reopened while a switch runs or after it failed, the chips show that
                        // switch's unit.
                        initial={unitFromOptionId(decision.unit, pending ?? failedOption ?? '')}
                        sendDisabledUntilChanged
                        busy={busy}
                        pendingText={pending ? switchPendingText(choice.planner) : null}
                        onSend={(unit) => onSwitch?.(choiceId, unitOptionId(unit))}
                    />
                </div>
            )}
            {switchable && open && !decision?.unit && decision?.options && (
                <div className={styles.options} role="group" aria-label={choice.name}>
                    {decision.options.map((option) => {
                        const active = isActiveOption(decision, option);
                        const isPending = option.option_id === pending;
                        const inert = busy || !isSelectable(decision, option);
                        const sub =
                            option.status === 'unavailable'
                                ? option.reason
                                : option.status === 'partial' && option.years
                                  ? `Covers ${yearsText(option.years)}`
                                  : null;

                        return (
                            <button
                                key={option.option_id}
                                type="button"
                                aria-pressed={active}
                                aria-busy={isPending || undefined}
                                aria-disabled={(inert && !active) || undefined}
                                className={classNames(
                                    styles.option,
                                    active && styles.optionOn,
                                    isPending && styles.optionPending,
                                )}
                                onClick={() =>
                                    !inert && choiceId && onSwitch?.(choiceId, option.option_id)
                                }
                            >
                                <span className={styles.radio} />
                                <span className={styles.optionLabel}>
                                    {option.label}
                                    {sub && <span className={styles.optionSub}>{sub}</span>}
                                </span>
                                {isPending && (
                                    <span className={styles.optionTag}>
                                        <span className={styles.spin} />
                                        {switchPendingText(choice.planner)}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            )}
            <NoticeRegion notice={notice} onRetry={retry} />
        </div>
    );
};

/**
 * An approved plan passes neither `plan` nor `onSwitch`. One row opens at a time: the one being
 * switched, else the one whose switch failed, until the user opens or closes another.
 */
export const PlanLedger = ({
    view,
    plan = null,
    onSwitch,
    reasons = false,
    columns = false,
    className,
}: {
    view: PlanView;
    plan?: PlanState | null;
    onSwitch?: Switch;
    reasons?: boolean;
    columns?: boolean;
    className?: string;
}) => {
    const [picked, setPicked] = useState<{ plan: PlanState | null; open?: string | null }>({
        plan,
    });
    // An option that held focus unmounts without a blur, so this stays set across a re-offer.
    const hadFocusRef = useRef(false);

    if (picked.plan !== plan) {
        setPicked({ plan });
    }

    const open =
        picked.plan === plan && picked.open !== undefined
            ? picked.open
            : (plan?.switching?.choiceId ?? plan?.notice?.choiceId ?? null);
    const rowIds = new Set(view.choices.map((choice) => choice.decision?.choice_id));
    const general =
        plan?.notice && !(plan.notice.choiceId && rowIds.has(plan.notice.choiceId))
            ? plan.notice
            : null;

    const sections = ledgerSections(view);
    const ruled = sections.length > 0;

    if (!ruled && !plan) {
        return null;
    }

    return (
        <div
            className={classNames(
                (ruled || general) && styles.ledger,
                columns && styles.columns,
                className,
            )}
            onFocus={() => {
                hadFocusRef.current = true;
            }}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    hadFocusRef.current = false;
                }
            }}
        >
            {sections.map((section) => (
                <Fragment key={section.key}>
                    <p className={styles.head}>{section.head}</p>
                    {section.choices.map((choice) => (
                        <ChoiceRow
                            key={choice.key}
                            choice={choice}
                            plan={plan}
                            open={open === choice.key}
                            reasons={reasons}
                            refocus={hadFocusRef}
                            onSwitch={onSwitch}
                            onToggle={() =>
                                setPicked({ plan, open: open === choice.key ? null : choice.key })
                            }
                        />
                    ))}
                    {section.moved.map((move) => (
                        <p key={move.key} className={classNames(styles.row, styles.moved)}>
                            <span className={styles.was}>
                                Changed from {move.from} to {move.to}.
                                {move.reason && ` ${move.reason}`}
                            </span>
                        </p>
                    ))}
                </Fragment>
            ))}
            <div className={classNames(general && styles.row)}>
                <NoticeRegion notice={general} />
            </div>
        </div>
    );
};
