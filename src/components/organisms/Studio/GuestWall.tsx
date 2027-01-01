'use client';

import { useRouter } from 'next/navigation';

import styles from './GuestWall.module.scss';

import Button from '@/components/atoms/Button/Button';

const GuestWall = ({ prompts }: { prompts: number }) => {
    const router = useRouter();

    return (
        <div className={styles.wall} role="status">
            <p className={styles.copy}>
                Guests get {prompts} prompts a day on each network, and you&apos;ve used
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
