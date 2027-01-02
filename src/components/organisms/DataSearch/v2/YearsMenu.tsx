'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useId, useState } from 'react';

import styles from '../DataSearch.module.scss';
import { OptionRow, SlotMenu, stopMenuFieldTypeahead } from '../SlotMenu';

import partStyles from './AnswerParts.module.scss';

import Button from '@/components/atoms/Button/Button';
import type { PartDefinite, Token } from '@/lib/search/v2/types';
import {
    allYearsAction,
    yearsAction,
    yearsChoice,
    type ViewAction,
    type YearsChoice,
} from '@/lib/search/v2/view';

const YearsForm = ({
    choice,
    dataset,
    onPick,
}: {
    choice: YearsChoice;
    dataset: string;
    onPick: (action: ViewAction) => void;
}) => {
    const [from, setFrom] = useState(choice.from);
    const [to, setTo] = useState(choice.to);
    const noteId = useId();
    const action = yearsAction(dataset, from, to);
    const unchanged = from.trim() === choice.from && to.trim() === choice.to;
    const field = {
        className: styles.slotInput,
        'data-menu-field': 'field',
        onKeyDown: stopMenuFieldTypeahead,
        inputMode: 'numeric',
        maxLength: 4,
        autoComplete: 'off',
        'aria-describedby': choice.data ? noteId : undefined,
    } as const;

    return (
        <form
            className={partStyles.years}
            onSubmit={(event) => {
                event.preventDefault();

                if (action && !unchanged) onPick(action);
            }}
        >
            <div className={partStyles.yearsInputs}>
                <input
                    {...field}
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                    placeholder="First"
                    aria-label="Start year"
                />
                <span aria-hidden="true">–</span>
                <input
                    {...field}
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                    placeholder="Latest"
                    aria-label="End year"
                />
            </div>
            {choice.data && (
                <p id={noteId} className={styles.slotNote}>
                    Data from {choice.data.from} to {choice.data.to}.
                </p>
            )}
            <Button
                variant="dark"
                full
                type="submit"
                data-menu-field="field"
                disabled={!action || unchanged}
            >
                Apply
            </Button>
        </form>
    );
};

/** A period token's menu: every year with data, or a first and a last year.
 *  Each posts an edit of the dataset's window. */
export const YearsMenu = ({
    part,
    token,
    onPick,
}: {
    part: PartDefinite;
    token: Token;
    onPick: (action: ViewAction) => void;
}) => {
    const [open, setOpen] = useState(false);
    const choice = yearsChoice(part, token);
    const pick = (action: ViewAction) => {
        setOpen(false);
        onPick(action);
    };

    return (
        <SlotMenu
            label={token.text}
            title="Years"
            ariaLabel={`Years: ${token.text}`}
            open={open}
            onOpenChange={setOpen}
        >
            <DropdownMenu.Item
                asChild
                onSelect={() => {
                    if (!choice.all) pick(allYearsAction(part.dataset.id));
                }}
            >
                <OptionRow checked={choice.all}>All years</OptionRow>
            </DropdownMenu.Item>
            <YearsForm choice={choice} dataset={part.dataset.id} onPick={pick} />
        </SlotMenu>
    );
};
