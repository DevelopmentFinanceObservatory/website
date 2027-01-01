// No path-alias imports, so `node --test` imports this module directly.

import { type InterruptTextCount, interruptTextCount } from './interruptText.ts';
import type { PlanState } from './plan.ts';

export type EditTarget = { id: string; title: string };

export type ComposerPlan = Pick<PlanState, 'live' | 'switching'> | null;

export type ComposerMode = 'wall' | 'clarify' | 'input';

/** The guest wall comes first. A question the agent asked shows its picker unless a plan awaits
 *  review, whose card is already above the field. */
export const composerMode = ({
    walled,
    plan,
    clarify,
}: {
    walled: boolean;
    plan: ComposerPlan;
    clarify: boolean;
}): ComposerMode => {
    if (walled) {
        return 'wall';
    }

    return !plan && clarify ? 'clarify' : 'input';
};

/** The harness caps an amendment (a plan's "Propose changes"). A follow-up turn has no such cap
 *  here, so outside a live plan the count is of nothing. */
export const amendmentCount = (draft: string, plan: ComposerPlan): InterruptTextCount =>
    interruptTextCount(plan?.live ? draft.trim() : '');

export type FollowUpAction =
    | { kind: 'hold' }
    | { kind: 'amend'; text: string }
    | {
          kind: 'card';
          text: string;
          options: { componentId: string; intent: 'follow_up'; title: string };
      }
    | { kind: 'send'; text: string };

/** An empty draft, a plan switch in flight (it holds the pause) and an amendment over the cap hold.
 *  While a plan awaits review the trimmed text is an amendment. A read-only plan card awaits
 *  nothing, so the text asks again. A turn takes the draft as typed. */
export const followUpAction = ({
    draft,
    plan,
    editTarget,
}: {
    draft: string;
    plan: ComposerPlan;
    editTarget: EditTarget | null;
}): FollowUpAction => {
    if (!draft.trim() || plan?.switching || amendmentCount(draft, plan).over) {
        return { kind: 'hold' };
    }

    if (plan?.live) {
        return { kind: 'amend', text: draft.trim() };
    }

    if (editTarget) {
        return {
            kind: 'card',
            text: draft,
            options: { componentId: editTarget.id, intent: 'follow_up', title: editTarget.title },
        };
    }

    return { kind: 'send', text: draft };
};

export const composerField = ({
    plan,
    editTarget,
}: {
    plan: ComposerPlan;
    editTarget: EditTarget | null;
}): { placeholder: string; label: string } => {
    if (plan?.live) {
        return { placeholder: 'Propose changes or ask a follow up...', label: 'Propose changes' };
    }

    if (editTarget) {
        return { placeholder: 'Ask about this card...', label: 'Ask about this card' };
    }

    return { placeholder: 'Ask a follow up...', label: 'Ask a follow up' };
};
