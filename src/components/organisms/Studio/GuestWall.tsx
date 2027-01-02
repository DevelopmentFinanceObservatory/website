'use client';

import { useRouter } from 'next/navigation';

import styles from './GuestWall.module.scss';

import Button from '@/components/atoms/Button/Button';
import { retryGuestCheck } from '@/lib/studio/guestCheck';
import { useGuestCheck } from '@/lib/studio/useGuestCheck';

/**
 * What a guest sees in place of the prompt once the day's free prompts are
 * spent (`waiting`: asked, and not sent before the bot check passes) or the
 * bot check did not pass: why, and the way in. Replaces the
 * landing prompt and the chat's follow-up input alike.
 */
const GuestWall = ({ prompts, waiting }: { prompts: number; waiting: boolean }) => {
    const router = useRouter();
    const check = useGuestCheck();
    const copy =
        check.status === 'failed'
            ? 'The check that keeps bots out could not run. Try again, turn off a content blocker, or sign in.'
            : check.status === 'limited'
              ? "Today's guest sessions from this network are used up. Sign in, or try again tomorrow."
              : check.status === 'off'
                ? "Guest access is not available at the moment. Sign in to use Studio. It's free."
                : waiting
                  ? 'The last of your free prompts for today is waiting for the bot check.'
                  : `Guests get ${prompts} prompts a day on each network, and you've used today's. Sign in to keep exploring Studio. It's free.`;

    return (
        <div className={styles.wall} role="status">
            <p className={styles.copy}>{copy}</p>
            <div className={styles.actions}>
                {check.status === 'failed' && (
                    <Button variant="bordered" onClick={retryGuestCheck}>
                        Try again
                    </Button>
                )}
                <Button
                    variant="dark"
                    icon="arrow-up-right"
                    onClick={() => router.push('/login?next=/studio')}
                >
                    Sign in
                </Button>
            </div>
        </div>
    );
};

export default GuestWall;
