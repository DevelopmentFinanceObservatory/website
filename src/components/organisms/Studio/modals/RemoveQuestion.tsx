import { useId } from 'react';

import styles from './ShareModal.module.scss';

import Button from '@/components/atoms/Button/Button';

/** Where a link's removal stands, once asked for. */
export type RemoveState = 'busy' | 'refused' | 'failed';

/** The question before a link is removed, with its two answers. */
const RemoveQuestion = ({
    ref,
    keepRef,
    state,
    onKeep,
    onRemove,
}: {
    ref?: React.Ref<HTMLDivElement>;
    keepRef: React.Ref<HTMLElement>;
    state: RemoveState | undefined;
    onKeep: () => void;
    onRemove: () => void;
}) => {
    const id = useId();
    const busy = state === 'busy';

    return (
        <div ref={ref} className={styles.question}>
            <p id={id} className={styles.copyText}>
                Remove this link? Its page, every embed of it and its downloads stop working for
                everyone. This cannot be undone.
            </p>
            {(state === 'failed' || state === 'refused') && (
                <p className={styles.error} role="alert">
                    {state === 'failed'
                        ? "Couldn't remove the link. Try again."
                        : 'This link could not be removed.'}
                </p>
            )}
            <div className={styles.actions}>
                <Button
                    variant="bordered"
                    small
                    ref={keepRef}
                    aria-describedby={id}
                    onClick={onKeep}
                    disabled={busy}
                >
                    Keep link
                </Button>
                {state !== 'refused' && (
                    <Button
                        variant="dark"
                        small
                        aria-describedby={id}
                        onClick={onRemove}
                        disabled={busy}
                    >
                        {busy ? 'Removing…' : 'Remove link'}
                    </Button>
                )}
            </div>
        </div>
    );
};

export default RemoveQuestion;
