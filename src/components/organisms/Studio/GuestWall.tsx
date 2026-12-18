'use client';

import { useRouter } from 'next/navigation';

import styles from './GuestWall.module.scss';

import { useStudioModel } from './hooks/studioContext';

import Button from '@/components/atoms/Button/Button';
import { COUNT_TOKEN } from '@/lib/cms/content';
import { GUEST_PROMPTS } from '@/lib/studio/promptAllowance';

/**
 * What a guest sees in place of the prompt once the free prompts are spent:
 * the CMS's message (`studioPage.guestLimit`), with the count written in
 * from GUEST_PROMPTS, and the way in. Replaces the landing prompt and the
 * chat's follow-up input alike.
 */
const GuestWall = () => {
    const router = useRouter();
    const { copy } = useStudioModel();

    // A share has no guest and passes no copy.
    if (!copy) {
        return null;
    }

    return (
        <div className={styles.wall} role="status">
            <p className={styles.copy}>
                {copy.guestLimit.replace(COUNT_TOKEN, String(GUEST_PROMPTS))}
            </p>
            <Button
                variant="dark"
                icon="arrow-up-right"
                onClick={() => router.push('/login?next=/studio')}
            >
                Sign in
            </Button>
        </div>
    );
};

export default GuestWall;
