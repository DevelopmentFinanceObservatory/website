'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

import styles from './AdminApiKeys.module.scss';

import Icon from '@/components/atoms/Icon/Icon';

const DEBOUNCE_MS = 300;

/** A GET form, so it works without JavaScript. */
const AdminSearch = ({ defaultValue }: { defaultValue: string }) => {
    const router = useRouter();
    const pathname = usePathname();
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

    useEffect(() => () => clearTimeout(timer.current), []);

    const follow = (value: string) => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            const query = value.trim();

            router.replace(query ? `${pathname}?q=${encodeURIComponent(query)}` : pathname);
        }, DEBOUNCE_MS);
    };

    return (
        <form className={styles.search} method="get" role="search">
            {/* A form with one text field submits on Enter, so it needs no button. */}
            <label className={styles.searchField}>
                <span className={styles.visuallyHidden}>Search by email address</span>
                <Icon name="search" className={styles.searchIcon} />
                <input
                    className={styles.searchInput}
                    type="search"
                    name="q"
                    defaultValue={defaultValue}
                    maxLength={320}
                    autoComplete="off"
                    placeholder="Search by email address..."
                    onChange={(event) => follow(event.target.value)}
                />
            </label>
        </form>
    );
};

export default AdminSearch;
