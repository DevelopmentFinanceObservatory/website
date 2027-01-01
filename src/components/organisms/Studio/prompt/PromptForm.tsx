'use client';

import classNames from 'classnames';
import { type FormHTMLAttributes, type RefObject, useRef } from 'react';

import styles from './PromptForm.module.scss';

import Icon from '@/components/atoms/Icon/Icon';
import { useGrowFallback } from '@/hooks/useGrowFallback';

export type PromptField = HTMLInputElement | HTMLTextAreaElement;

type PromptFormProps = {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    placeholder: string;
    label: string;
    submitLabel: string;
    variant?: 'landing' | 'chat';
    // Wraps and grows with the text. Off by default: the History page's search is a one-line field,
    // and a growing one would push its results around as you type.
    grow?: boolean;
    inputRef?: RefObject<PromptField | null>;
    invalid?: boolean;
    describedBy?: string;
} & Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit' | 'onChange'>;

const PromptForm = ({
    value,
    onChange,
    onSubmit,
    placeholder,
    label,
    submitLabel,
    variant = 'landing',
    grow = false,
    inputRef,
    invalid = false,
    describedBy,
    className,
    ...rest
}: PromptFormProps) => {
    const ownRef = useRef<PromptField>(null);
    const field = inputRef ?? ownRef;

    useGrowFallback(field, value, grow);

    const shared = {
        className: styles.promptInput,
        value,
        placeholder,
        'aria-label': label,
        'aria-invalid': invalid || undefined,
        'aria-describedby': describedBy,
    };

    return (
        <form
            className={classNames(
                styles.prompt,
                variant === 'chat' && styles.chatPrompt,
                grow && styles.promptGrow,
                className,
            )}
            onSubmit={(event) => {
                event.preventDefault();
                onSubmit();
            }}
            {...rest}
        >
            {grow ? (
                <textarea
                    {...shared}
                    ref={field as RefObject<HTMLTextAreaElement | null>}
                    rows={1}
                    // A question is one sentence, so a pasted newline becomes a space.
                    onChange={(event) => onChange(event.target.value.replace(/\s*\n\s*/g, ' '))}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            onSubmit();
                        }
                    }}
                />
            ) : (
                <input
                    {...shared}
                    ref={field as RefObject<HTMLInputElement | null>}
                    onChange={(event) => onChange(event.target.value)}
                />
            )}
            <button
                type="submit"
                className={styles.promptSubmit}
                aria-label={submitLabel}
                disabled={invalid}
            >
                <Icon name="arrow" className={styles.promptSubmitIcon} />
            </button>
        </form>
    );
};

export default PromptForm;
