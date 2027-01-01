'use client';

import { useState } from 'react';

import styles from './TextCardModal.module.scss';

import { useOpenFocus } from './useOpenFocus';

import Button from '@/components/atoms/Button/Button';
import Modal from '@/components/molecules/Modal/Modal';

const EditTitleModal = ({
    open,
    onOpenChange,
    current,
    original,
    onSubmit,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    current: string;
    original: string;
    // `opened` is the title the dialog opened on. `reset` is whether `title` came from Reset, with
    // nothing typed since.
    onSubmit: (title: string, from: { opened: string; reset: boolean }) => void;
}) => {
    const [title, setTitle] = useState(current);
    const [opened] = useState(current);
    const [reset, setReset] = useState(false);
    const field = useOpenFocus<HTMLTextAreaElement>(open);
    const canSave = title.trim().length > 0;

    const submit = (event: React.FormEvent) => {
        event.preventDefault();

        if (!canSave) {
            return;
        }

        onSubmit(title.trim(), { opened, reset });
        onOpenChange(false);
    };

    return (
        <Modal
            open={open}
            onOpenChange={onOpenChange}
            title="Edit Title"
            fit
            actions={
                <Button
                    variant="paper"
                    onClick={() => {
                        setTitle(original);
                        setReset(true);
                    }}
                >
                    Reset
                </Button>
            }
        >
            <form className={styles.form} onSubmit={submit}>
                <label className={styles.field}>
                    <span className={styles.label}>Title</span>
                    {/* A wrapping textarea, so a long title stays fully visible. Titles are
                        single-line, so Enter saves. */}
                    <textarea
                        ref={field}
                        className={styles.titleArea}
                        value={title}
                        placeholder="Enter title…"
                        rows={2}
                        onChange={(event) => {
                            setTitle(event.target.value.replace(/\n/g, ' '));
                            setReset(false);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                submit(event);
                            }
                        }}
                    />
                </label>
                <div className={styles.actions}>
                    <Button variant="dark" wide icon="arrow" type="submit" disabled={!canSave}>
                        Save Changes
                    </Button>
                </div>
            </form>
        </Modal>
    );
};

export default EditTitleModal;
