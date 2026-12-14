'use client';

import { useState } from 'react';

import styles from './ApiKeysPanel.module.scss';
import OriginsField, { useOriginLines } from './OriginsField';

import Button from '@/components/atoms/Button/Button';

type OriginsEditorProps = {
    origins: string[];
    // Answers the server's refusal, or null once the origins are saved.
    onSave: (origins: string[]) => Promise<string | null>;
};

// The editing form, mounted fresh each time it opens so it starts from the stored list.
const OriginsForm = ({ origins, onSave, onDone }: OriginsEditorProps & { onDone: () => void }) => {
    const lines = useOriginLines(origins);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const save = async (event: React.FormEvent) => {
        event.preventDefault();

        const checked = lines.check();

        if (busy || !checked) {
            return;
        }

        setBusy(true);
        setError(null);

        const refused = await onSave(checked);

        setBusy(false);

        if (refused) {
            setError(refused);
        } else {
            onDone();
        }
    };

    return (
        <form className={styles.form} onSubmit={save}>
            <OriginsField state={lines} label="Allowed origins" disabled={busy} autoFocus />
            <p className={styles.muted}>A change takes up to a minute to apply.</p>
            {error && (
                <p className={styles.error} role="alert">
                    {error}
                </p>
            )}
            <div className={styles.actions}>
                <Button small variant="paper" disabled={busy} onClick={onDone}>
                    Cancel
                </Button>
                <Button small variant="dark" type="submit" disabled={busy}>
                    {busy ? 'Saving…' : 'Save origins'}
                </Button>
            </div>
        </form>
    );
};

/** A publishable key's origins, with Edit to replace them in place. */
const OriginsEditor = ({ origins, onSave }: OriginsEditorProps) => {
    const [editing, setEditing] = useState(false);

    if (editing) {
        return <OriginsForm origins={origins} onSave={onSave} onDone={() => setEditing(false)} />;
    }

    return (
        <div className={styles.originsBlock}>
            <span className={styles.fieldLabel}>Allowed origins</span>
            <ul className={styles.origins}>
                {origins.map((origin) => (
                    <li key={origin}>{origin}</li>
                ))}
            </ul>
            <div className={styles.actions}>
                <Button small variant="paper" onClick={() => setEditing(true)}>
                    Edit origins
                </Button>
            </div>
        </div>
    );
};

export default OriginsEditor;
