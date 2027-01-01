'use client';

import classNames from 'classnames';
import { useState } from 'react';

import { PlanApproveBar } from './PlanApproveBar';
import styles from './PlanCard.module.scss';
import { PlanCaveats, PlanLedger, PlanMeta } from './PlanLedger';
import PlanModal from './PlanModal';
import type { ChatState } from '../hooks/useChat';

import Button from '@/components/atoms/Button/Button';
import { STEPS_UPDATED, answerStepOf, planView, stepCount, switchOutcome } from '@/lib/studio/plan';

type PlanCardProps = {
    plan: NonNullable<ChatState['plan']>;
    onApprove: () => void;
    onCancel: () => void;
    onSwitch?: (choiceId: string, optionId: string) => void;
};

/**
 * The research plan awaiting review, in the chat foot. Changes go through the chat input below,
 * which ChatPanel turns into the amend field while the plan is pending.
 *
 * What a switch changed is also written out in one polite live region, empty between switches, so
 * it is announced when the fresh plan arrives.
 *
 * A card whose pause has ended (a switch ended without a fresh plan) is read-only, with no bar.
 */
const PlanCard = ({ plan, onApprove, onCancel, onSwitch }: PlanCardProps) => {
    const [open, setOpen] = useState(false);
    const view = planView(plan);
    const answer = answerStepOf(view);
    const busy = !!plan.switching;
    const steps = stepCount(view.steps.length);

    return (
        <div className={styles.planWrap}>
            <section className={styles.plan} aria-label="Proposed research plan">
                <header className={styles.head}>
                    <PlanMeta view={view} />
                    <p className={styles.title}>{view.title}</p>
                    {view.summary && <p className={styles.summary}>{view.summary}</p>}
                </header>
                <PlanLedger view={view} plan={plan} onSwitch={onSwitch} />
                <div className={classNames(styles.stepsLine, busy && styles.dim)}>
                    {answer && (
                        <>
                            <p className={styles.stepsTop}>
                                {view.steps.length > 1
                                    ? `${steps}. The answer comes from:`
                                    : 'One step'}
                            </p>
                            <p className={styles.answer}>
                                <span className={styles.dot} />
                                <span className={styles.answerLabel}>{answer.label}</span>
                            </p>
                        </>
                    )}
                    {plan.stepsUpdated && <p className={styles.updated}>{STEPS_UPDATED}</p>}
                    <PlanCaveats caveats={view.caveats} className={styles.caveats} />
                    <Button
                        variant="bordered"
                        full
                        className={styles.viewPlan}
                        disabled={busy}
                        onClick={() => setOpen(true)}
                    >
                        {`View full plan (${steps})`}
                    </Button>
                </div>
                <p className={styles.outcome} aria-live="polite">
                    {switchOutcome(view, plan).join(' ')}
                </p>
            </section>
            {plan.live && (
                <PlanApproveBar
                    busy={busy}
                    onApprove={onApprove}
                    onCancel={onCancel}
                    className={styles.proceed}
                />
            )}
            <PlanModal
                view={view}
                plan={plan}
                open={open}
                onOpenChange={setOpen}
                onSwitch={onSwitch}
                onApprove={() => {
                    setOpen(false);
                    onApprove();
                }}
                onCancel={() => {
                    setOpen(false);
                    onCancel();
                }}
            />
        </div>
    );
};

export default PlanCard;
