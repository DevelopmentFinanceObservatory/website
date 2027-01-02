'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import styles from './GuestCheck.module.scss';

import Turnstile from '@/components/atoms/Turnstile/Turnstile';
import { setGuestCheck } from '@/lib/studio/guestCheck';
import { registerStudioGuest } from '@/lib/studio/guestRegistration';
import { useGuestCheck } from '@/lib/studio/useGuestCheck';

// A script that a network drops without an error never calls back.
const SILENCE_MS = 15_000;

const Attempt = ({ siteKey }: { siteKey: string }) => {
    const [asking, setAsking] = useState(false);
    const registering = useRef(false);
    const left = useRef(false);

    useEffect(() => {
        left.current = false;

        return () => {
            left.current = true;
        };
    }, []);

    useEffect(() => {
        if (asking) return;

        const timer = setTimeout(() => {
            if (!registering.current) setGuestCheck('failed');
        }, SILENCE_MS);

        return () => clearTimeout(timer);
    }, [asking]);

    const register = async (token: string | null) => {
        if (!token || registering.current) return;

        registering.current = true;

        const registration = await registerStudioGuest(token);

        if (!left.current) {
            setGuestCheck(registration === 'registered' ? 'passed' : registration);
        }
    };

    return (
        <div className={styles.check}>
            <Turnstile
                siteKey={siteKey}
                onToken={(token) => void register(token)}
                onUnavailable={() => {
                    if (!registering.current) setGuestCheck('failed');
                }}
                onInteraction={() => setAsking(true)}
            />
        </div>
    );
};

/**
 * The bot check of a guest's visit, which runs while the Studio shows. It
 * stands before the Studio in the tree, so its effect marks the check as
 * running before any effect there can send a question.
 */
const GuestCheck = ({ siteKey }: { siteKey: string | null }) => {
    const { status, attempt } = useGuestCheck();

    useLayoutEffect(() => {
        setGuestCheck(siteKey ? 'pending' : 'off');

        return () => setGuestCheck('none');
    }, [siteKey]);

    return siteKey && status === 'pending' ? <Attempt key={attempt} siteKey={siteKey} /> : null;
};

export default GuestCheck;
