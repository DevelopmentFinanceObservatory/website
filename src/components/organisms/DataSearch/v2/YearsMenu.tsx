'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useId, useState, type KeyboardEvent } from 'react';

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

// Radix cancels Tab inside its menus, so the form moves it between its fields,
// round from the last to the first.
const onFieldKey = (event: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) => {
    if (event.key !== 'Tab') {
        stopMenuFieldTypeahead(event);
        return;
    }

    const fields = [...(event.currentTarget.form?.querySelectorAll<HTMLElement>(':enabled') ?? [])];
    const at = fields.indexOf(event.currentTarget) + (event.shiftKey ? -1 : 1);

    event.preventDefault();
    fields.at(at % fields.length)?.focus();
};

const YearsForm = ({
    choice,
    part,
    onPick,
}: {
    choice: YearsChoice;
    part: PartDefinite;
    onPick: (action: ViewAction) => void;
}) => {
    const [from, setFrom] = useState(choice.from);
    const [to, setTo] = useState(choice.to);
    const noteId = useId();
    const action = yearsAction(part, from, to);
    const unchanged = from.trim() === choice.from && to.trim() === choice.to;
    const field = {
        className: styles.slotInput,
        'data-menu-field': 'field',
        onKeyDown: onFieldKey,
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
                onKeyDown={onFieldKey}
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
                    if (!choice.all) pick(allYearsAction(part));
                }}
            >
                <OptionRow checked={choice.all}>All years</OptionRow>
            </DropdownMenu.Item>
            <YearsForm choice={choice} part={part} onPick={pick} />
        </SlotMenu>
    );
};
