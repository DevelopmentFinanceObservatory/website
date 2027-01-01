'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

import styles from './AccountMenu.module.scss';
import DeleteAccountModal from './DeleteAccountModal';

import Button from '@/components/atoms/Button/Button';
import ApiKeysPanel from '@/components/organisms/ApiKeys/ApiKeysPanel';
import { useSiteNavigate } from '@/hooks/useSiteNavigate';
import { signOut, useSession } from '@/lib/auth/client';
import { IS_SITE } from '@/lib/site';

/** Admin is a server setting, so the menu asks on first open. The prototypes app never asks. */
type AccountMenuProps = {
    className?: string;
};

const AccountMenu = ({ className }: AccountMenuProps) => {
    const { data: session, isPending } = useSession();
    const router = useRouter();
    const navigate = useSiteNavigate();
    const pathname = usePathname();
    const [deleteOpen, setDeleteOpen] = useState(false);
    // Keys the modal per opening, so its fields start clean.
    const [deleteSeq, setDeleteSeq] = useState(0);
    // Keyed per opening, like the modal above.
    const [keysOpen, setKeysOpen] = useState(false);
    const [keysSeq, setKeysSeq] = useState(0);
    // The user id the admin answer belongs to, so another sign-in asks again.
    const [admin, setAdmin] = useState<{ userId: string; admin: boolean } | null>(null);

    if (!session) {
        return (
            <Button
                className={className}
                icon="user"
                aria-label={isPending ? 'Account' : 'Sign in'}
                onClick={() => {
                    // In the prototypes app usePathname() drops the basePath, so read the address.
                    const here = IS_SITE ? pathname : window.location.pathname;

                    navigate(`/login?next=${encodeURIComponent(here)}`);
                }}
            />
        );
    }

    const { user } = session;
    const isAdmin = admin?.userId === user.id && admin.admin;

    const askAdmin = (open: boolean) => {
        if (!open || !IS_SITE || admin?.userId === user.id) {
            return;
        }
        const userId = user.id;

        fetch('/api/account/admin', { cache: 'no-store' })
            .then((response) => (response.ok ? response.json() : { admin: false }))
            .then(
                (body: { admin?: unknown }) => setAdmin({ userId, admin: body.admin === true }),
                () => setAdmin({ userId, admin: false }),
            );
    };

    const leave = async () => {
        await signOut();
        // Studio is account-only, so leaving it signed out goes home.
        if (IS_SITE && pathname.startsWith('/studio')) {
            router.push('/');
        } else {
            router.refresh();
        }
    };

    return (
        // Non-modal: on touch the modal variant never showed and left the page locked.
        <DropdownMenu.Root modal={false} onOpenChange={askAdmin}>
            <DropdownMenu.Trigger asChild>
                <Button className={className} icon="user" aria-label="Account" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content
                    className={styles.content}
                    align="end"
                    sideOffset={8}
                    collisionPadding={10}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                >
                    <div className={styles.who}>
                        {user.image ? (
                            // Google avatar — a plain img, it's a remote URL we don't optimise.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                className={styles.avatar}
                                src={user.image}
                                alt=""
                                referrerPolicy="no-referrer"
                            />
                        ) : (
                            <span className={styles.avatarFallback} aria-hidden>
                                {(user.name || user.email).charAt(0).toUpperCase()}
                            </span>
                        )}
                        <span className={styles.whoText}>
                            <span className={styles.name}>{user.name || 'Account'}</span>
                            <span className={styles.email}>{user.email}</span>
                        </span>
                    </div>
                    <DropdownMenu.Separator className={styles.separator} />
                    <DropdownMenu.Item asChild onSelect={() => navigate('/history')}>
                        <button type="button" className={styles.item}>
                            My History
                        </button>
                    </DropdownMenu.Item>
                    {IS_SITE && (
                        <DropdownMenu.Item
                            asChild
                            onSelect={() => {
                                setKeysSeq((n) => n + 1);
                                setKeysOpen(true);
                            }}
                        >
                            <button type="button" className={styles.item}>
                                API keys
                            </button>
                        </DropdownMenu.Item>
                    )}
                    {isAdmin && (
                        <DropdownMenu.Item asChild onSelect={() => navigate('/admin/api-keys')}>
                            <button type="button" className={styles.item}>
                                User management
                            </button>
                        </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Item asChild onSelect={leave}>
                        <button type="button" className={styles.item}>
                            Sign out
                        </button>
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className={styles.separator} />
                    <DropdownMenu.Item
                        asChild
                        onSelect={() => {
                            setDeleteSeq((n) => n + 1);
                            setDeleteOpen(true);
                        }}
                    >
                        <button
                            type="button"
                            className={classNames(styles.item, styles.itemDanger)}
                        >
                            Delete account
                        </button>
                    </DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
            {IS_SITE && (
                <ApiKeysPanel key={`keys-${keysSeq}`} open={keysOpen} onOpenChange={setKeysOpen} />
            )}
            <DeleteAccountModal
                key={`delete-${deleteSeq}`}
                open={deleteOpen}
                onOpenChange={setDeleteOpen}
            />
        </DropdownMenu.Root>
    );
};

export default AccountMenu;
