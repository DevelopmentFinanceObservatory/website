'use client';

import { useRouter } from 'next/navigation';

import styles from './GuestWall.module.scss';

import Button from '@/components/atoms/Button/Button';
import { GUEST_PROMPTS } from '@/lib/studio/promptAllowance';

/**
 * What a guest sees in place of the prompt once the day's free prompts are
 * spent: the allowance and the way in. Replaces the landing prompt and the chat's
 * follow-up input alike.
 */
const GuestWall = () => {
    const router = useRouter();

    return (
        <div className={styles.wall} role="status">
            <p className={styles.copy}>
                Guests get {GUEST_PROMPTS} prompts a day on each network, and you&apos;ve used
                today&apos;s. Sign in to keep exploring Studio. It&apos;s free.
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
