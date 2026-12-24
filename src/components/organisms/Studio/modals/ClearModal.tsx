'use client';

import { useRouter } from 'next/navigation';

import styles from './ClearModal.module.scss';

import Button from '@/components/atoms/Button/Button';
import Modal from '@/components/molecules/Modal/Modal';

/**
 * Asked before a guest's canvas is cleared, since nothing saves it. Signing in
 * keeps it: Studio stashes the canvas as the guest leaves for /login and
 * reopens it for the account, or once for the guest who comes back without
 * signing in (guestStash).
 */
const ClearModal = ({
    open,
    onOpenChange,
    onClear,
    onSignIn,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onClear: () => void;
    // Runs as the guest leaves for /login.
    onSignIn: () => void;
}) => {
    const router = useRouter();

    return (
        <Modal
            open={open}
            onOpenChange={onOpenChange}
            title="Clear this canvas?"
            placement="center"
            initialFocus="[data-keep]"
            // A phone opens this from the More actions menu, whose row is gone
            // by the time the dialog closes.
            returnFocus={() =>
                document.querySelector<HTMLElement>('button[aria-label="More actions"]')
            }
            footer={
                <div className={styles.actions}>
                    <Button variant="bordered" onClick={onClear}>
                        Clear
                    </Button>
                    <Button
                        variant="dark"
                        data-keep=""
                        onClick={() => {
                            onSignIn();
                            router.push('/login?next=/studio');
                        }}
                    >
                        Sign in to keep it
                    </Button>
                </div>
            }
        >
            <p className={styles.copy}>
                You are not signed in, so this canvas is not saved. Once cleared, it cannot be
                brought back.
            </p>
        </Modal>
    );
};

export default ClearModal;
