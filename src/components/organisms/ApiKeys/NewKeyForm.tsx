'use client';

import { useState } from 'react';

import type { NewKey } from './accountApi';
import styles from './ApiKeysPanel.module.scss';
import OriginsField, { useOriginLines } from './OriginsField';

import Button from '@/components/atoms/Button/Button';
import { MAX_LABEL_LENGTH } from '@/lib/apiKeys/settings';
import type { KeyKind } from '@/lib/auth/keyTag';

type NewKeyFormProps = {
    onCancel: () => void;
    // Answers the server's refusal, or null once the key is made.
    onCreate: (key: NewKey) => Promise<string | null>;
};

const KINDS: { kind: KeyKind; label: string; note: string }[] = [
    {
        kind: 'secret',
        label: 'Secret key',
        note: 'For scripts, pipelines and servers. Keep it out of web pages.',
    },
    {
        kind: 'publishable',
        label: 'Publishable key',
        note: 'A publishable key works only from pages on the origins you list, and carries the same limits as any key.',
    },
];

/**
 * The create step: a name and a kind for the key, and the origins of a
 * publishable key, checked line by line before it is sent. The server's
 * refusals show beneath it.
 */
const NewKeyForm = ({ onCancel, onCreate }: NewKeyFormProps) => {
    const [label, setLabel] = useState('');
    const [kind, setKind] = useState<KeyKind>('secret');
    const origins = useOriginLines();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();

        if (busy || !label.trim()) {
            return;
        }

        const allowedOrigins = kind === 'publishable' ? origins.check() : [];

        if (!allowedOrigins) {
            return;
        }

        setBusy(true);
        setError(null);
        setError(await onCreate({ label, kind, allowedOrigins }));
        setBusy(false);
    };

    return (
        <form className={styles.form} onSubmit={submit}>
            <label className={styles.field}>
                <span className={styles.fieldLabel}>Key name</span>
                <input
                    className={styles.input}
                    type="text"
                    maxLength={MAX_LABEL_LENGTH}
                    autoComplete="off"
                    autoFocus
                    required
                    value={label}
                    placeholder="For example, Data pipeline"
                    onChange={(event) => setLabel(event.target.value)}
                />
            </label>
            <fieldset className={styles.kinds}>
                <legend className={styles.fieldLabel}>Kind</legend>
                {KINDS.map((option) => (
                    <label key={option.kind} className={styles.kind}>
                        <input
                            type="radio"
                            name="kind"
                            value={option.kind}
                            checked={kind === option.kind}
                            onChange={() => setKind(option.kind)}
                        />
                        <span className={styles.kindText}>
                            <span className={styles.kindLabel}>{option.label}</span>
                            <span className={styles.muted}>{option.note}</span>
                        </span>
                    </label>
                ))}
            </fieldset>
            {kind === 'publishable' && (
                <OriginsField state={origins} label="Allowed origins" disabled={busy} />
            )}
            {error && (
                <p className={styles.error} role="alert">
                    {error}
                </p>
            )}
            <div className={styles.actions}>
                <Button small variant="paper" disabled={busy} onClick={onCancel}>
                    Cancel
                </Button>
                <Button small variant="dark" type="submit" disabled={busy || !label.trim()}>
                    {busy ? 'Creating…' : 'Create'}
                </Button>
            </div>
        </form>
    );
};

export default NewKeyForm;
