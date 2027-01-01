'use client';

import { useEffect, useRef } from 'react';

import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

export function useReveal<T extends HTMLElement>(margin = 12, deps: unknown[] = []) {
    const ref = useRef<T>(null);
    const reducedMotion = usePrefersReducedMotion();

    useEffect(() => {
        const el = ref.current;

        if (!el) {
            return;
        }

        if (reducedMotion) {
            el.querySelectorAll('[data-reveal-parked]').forEach((target) =>
                target.removeAttribute('data-reveal-parked'),
            );
            el.removeAttribute('data-reveal-parked');

            return;
        }

        const collect = () =>
            [
                ...(el.matches('[data-reveal], [data-reveal-group]') ? [el] : []),
                ...el.querySelectorAll<HTMLElement>('[data-reveal], [data-reveal-group]'),
            ].filter(
                (target) =>
                    target.hasAttribute('data-reveal-group') ||
                    target.closest('[data-reveal-group]') === null,
            );

        // The entrance is a CSS animation that plays once an element is styled, and this hook parks
        // elements so they replay on scroll. They park on leaving the viewport and unpark in the
        // middle band. A single band would loop, because the parked pose moves the element across
        // the band's edge.
        // The bands are rootMargins, since an element resting exactly on a viewport edge fools
        // ratio thresholds. The flag is an attribute because React rewrites className on re-render.
        const enter = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.removeAttribute('data-reveal-parked');
                    }
                });
            },
            { rootMargin: `-${margin}% 0px -${margin}% 0px`, threshold: 0 },
        );
        const leave = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) {
                        entry.target.setAttribute('data-reveal-parked', '');
                    }
                });
            },
            { rootMargin: '0px', threshold: 0 },
        );

        const observed = new WeakSet<Element>();

        const scan = () => {
            for (const target of collect()) {
                if (!observed.has(target)) {
                    observed.add(target);
                    enter.observe(target);
                    leave.observe(target);
                }
            }
        };

        scan();

        const mutations = new MutationObserver(scan);

        mutations.observe(el, { childList: true, subtree: true });

        return () => {
            enter.disconnect();
            leave.disconnect();
            mutations.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- deps is a caller-owned dependency list
    }, [margin, reducedMotion, ...deps]);

    return ref;
}

export const revealIndex = (i: number) => ({ '--i': i }) as React.CSSProperties;
