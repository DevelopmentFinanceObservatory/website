'use client';

import { useId, useState } from 'react';

import styles from './OriginsField.module.scss';

import { checkOriginLines, type LineProblem, originsText } from '@/lib/apiKeys/originLines';
import { MAX_ORIGINS } from '@/lib/apiKeys/origins';

type Faults = { problems: LineProblem[]; message: string | null };

const NO_FAULTS: Faults = { problems: [], message: null };

/**
 * The text of an origins field and its faults. `check` returns the origins
 * as the server will store them, or null and shows each fault beside its
 * line. Once a check has failed, every edit checks again, so a fixed line
 * loses its message as it is typed.
 */
export const useOriginLines = (initial: readonly string[] = []) => {
    const [text, setText] = useState(() => originsText(initial));
    const [faults, setFaults] = useState<Faults>(NO_FAULTS);
    const [checked, setChecked] = useState(false);

    const recheck = (value: string): string[] | null => {
        const result = checkOriginLines(value);

        setFaults(result.ok ? NO_FAULTS : result);

        return result.ok ? result.origins : null;
    };

    return {
        text,
        faults,
        change: (value: string) => {
            setText(value);

            if (checked) {
                recheck(value);
            }
        },
        check: (): string[] | null => {
            setChecked(true);

            return recheck(text);
        },
        clear: () => {
            setText('');
            setFaults(NO_FAULTS);
            setChecked(false);
        },
    };
};

export type OriginLinesState = ReturnType<typeof useOriginLines>;

type OriginsFieldProps = {
    state: OriginLinesState;
    label: string;
    disabled?: boolean;
    autoFocus?: boolean;
};

/** A publishable key's origins, one per line, with each line's fault listed under the field. */
const OriginsField = ({ state, label, disabled, autoFocus }: OriginsFieldProps) => {
    const hintId = useId();
    const faultsId = useId();
    const { problems, message } = state.faults;
    const faulty = problems.length > 0 || message !== null;
    const lines = Math.min(Math.max(state.text.split('\n').length, 2), 6);

    return (
        <div className={styles.field}>
            <label className={styles.label}>
                <span className={styles.labelText}>{label}</span>
                <textarea
                    className={styles.input}
                    rows={lines}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    autoFocus={autoFocus}
                    disabled={disabled}
                    value={state.text}
                    placeholder={'https://example.org\nhttp://localhost:3000'}
                    aria-invalid={faulty}
                    aria-describedby={faulty ? `${hintId} ${faultsId}` : hintId}
                    onChange={(event) => state.change(event.target.value)}
                />
            </label>
            <p id={hintId} className={styles.hint}>
                One origin per line, up to {MAX_ORIGINS}: https, a host and a port if needed. http
                only for localhost and 127.0.0.1.
            </p>
            {faulty && (
                <ul id={faultsId} className={styles.faults} role="alert">
                    {message && <li>{message}</li>}
                    {problems.map((problem) => (
                        <li key={problem.line}>
                            <span className={styles.line}>Line {problem.line}</span>{' '}
                            {problem.message}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

export default OriginsField;
