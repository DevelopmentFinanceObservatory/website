'use client';

import { useState } from 'react';

import styles from './ApprovedPlanPill.module.scss';
import PlanModal from './PlanModal';

import { approvedView, stepCount, type ApprovedPlan } from '@/lib/studio/plan';

const ApprovedPlanPill = ({ plan }: { plan: ApprovedPlan }) => {
    const [open, setOpen] = useState(false);
    const view = approvedView(plan);
    const counted = view.choices.map((choice) => choice.value).join('; ');
    const detail = `${stepCount(view.steps.length)}${counted ? ` / counted as ${counted}` : ''}`;

    return (
        <>
            <button
                type="button"
                className={styles.pill}
                aria-haspopup="dialog"
                title={`${view.title} · ${detail}`}
                onClick={() => setOpen(true)}
            >
                <span className={styles.icon} aria-hidden>
                    <i />
                    <i />
                    <i />
                </span>
                <span className={styles.title}>{view.title}</span>
                <span className={styles.state}>Approved plan</span>
            </button>
            <PlanModal view={view} open={open} onOpenChange={setOpen} />
        </>
    );
};

export default ApprovedPlanPill;
