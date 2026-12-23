'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';

import styles from './GuestWall.module.scss';

import Button from '@/components/atoms/Button/Button';
import Turnstile from '@/components/atoms/Turnstile/Turnstile';
import { registerStudioGuest } from '@/lib/studio/guestRegistration';

type GuestVerificationProps = { siteKey: string | null; onVerified: () => void };

const GuestVerification = ({ siteKey, onVerified }: GuestVerificationProps) => {
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [limited, setLimited] = useState(false);
    const [checking, setChecking] = useState(false);
    const inFlight = useRef(false);

    const verify = async (token: string | null) => {
        if (!token || inFlight.current) return;

        inFlight.current = true;
        setChecking(true);
        const registration = await registerStudioGuest(token);
        if (registration === 'registered') {
            onVerified();

            return;
        }

        inFlight.current = false;
        setChecking(false);
        if (registration === 'limited') setLimited(true);
        else setFailed(true);
    };

    const open = siteKey && !limited;

    return (
        <section className={styles.wall} aria-label="Guest access to Studio">
            <p className={styles.copy} role="status">
                {!siteKey
                    ? 'Guest access is temporarily unavailable.'
                    : limited
                      ? "Today's guest sessions from this network are used up. Sign in, or try again tomorrow."
                      : failed
                        ? 'Verification could not be completed. Try again.'
                        : checking
                          ? 'Verifying your guest access…'
                          : 'Verify your guest access to start Studio.'}
            </p>
            {open && !failed && (
                <Turnstile
                    key={attempt}
                    siteKey={siteKey}
                    onToken={(token) => void verify(token)}
                    onUnavailable={() => {
                        if (!inFlight.current) setFailed(true);
                    }}
                />
            )}
            {open && failed && (
                <Button
                    variant="dark"
                    onClick={() => {
                        setFailed(false);
                        setAttempt((previous) => previous + 1);
                    }}
                >
                    Try again
                </Button>
            )}
            {!open && <Link href="/login?next=/studio">Sign in</Link>}
        </section>
    );
};

export default GuestVerification;
