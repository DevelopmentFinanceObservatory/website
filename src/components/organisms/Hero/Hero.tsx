'use client';

import classNames from 'classnames';
import { useEffect, useRef, useState } from 'react';

import styles from './Hero.module.scss';
import { startHeroNet } from './hero-net';

import Icon from '@/components/atoms/Icon/Icon';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import LogoSignature from '@/assets/svg/logo-signature.svg';
import WorldMap from '@/components/atoms/WorldMap/WorldMap';

// Keep in step with `ARROW_MS` in `Button.tsx`.
const ARROW_SWAP_MS = 750;
const HOVER_INTENT_MS = 150;

type HeroProps = {
    lines: string[];
    phoneLines?: string[];
    scrollLabel: string;
    scrollHref: string;
    description?: string;
    signature?: boolean;
    credit?: { label: string; href: string };
    titleId?: string;
};

const Hero = ({
    lines,
    phoneLines,
    scrollLabel,
    scrollHref,
    description,
    signature = true,
    credit,
    titleId = 'hero-title',
}: HeroProps) => {
    const sectionRef = useReveal<HTMLElement>(0);
    const innerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const reducedMotion = usePrefersReducedMotion();

    const [arrowSwapping, setArrowSwapping] = useState(false);
    const swappingRef = useRef(false);
    const intentRef = useRef(0);
    const swapTimerRef = useRef(0);

    const startArrowSwap = () => {
        if (swappingRef.current) {
            return;
        }

        intentRef.current = window.setTimeout(() => {
            swappingRef.current = true;
            setArrowSwapping(true);
            swapTimerRef.current = window.setTimeout(() => {
                swappingRef.current = false;
                setArrowSwapping(false);
            }, ARROW_SWAP_MS);
        }, HOVER_INTENT_MS);
    };

    useEffect(
        () => () => {
            window.clearTimeout(intentRef.current);
            window.clearTimeout(swapTimerRef.current);
        },
        [],
    );

    useEffect(() => {
        if (!innerRef.current || !canvasRef.current || !sectionRef.current) {
            return;
        }

        // The CSS entrances replay by themselves. The net replays its entrance when the section
        // comes back after having fully left, and pauses while away.
        return startHeroNet(innerRef.current, canvasRef.current, sectionRef.current);
        // The net reads the motion preference itself when it starts (a still
        // frame, or the live field); it restarts whenever the reader flips it.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- sectionRef is stable (useReveal's ref)
    }, [reducedMotion]);

    // One reveal group for the whole hero: the panels start at scale 0, too small for observers of
    // their own, so the observer watches the full-viewport section.
    return (
        <section
            ref={sectionRef}
            className={styles.hero}
            aria-labelledby="hero-title"
            data-reveal-group="trigger"
        >
            <div className={styles.decor} aria-hidden="true" data-reveal style={revealIndex(0)}>
                <WorldMap className={styles.map} />
            </div>
            <div className={styles.wrapper} data-reveal="text" style={revealIndex(1)}>
                <div ref={innerRef} className={styles.inner}>
                    <canvas ref={canvasRef} className={styles.net} aria-hidden="true" />
                    <div className={styles.core} data-reveal>
                        {/* Two breakings of the same copy, since the reveal spans force their line
                            breaks. CSS shows one set. */}
                        <h1 id={titleId} className={styles.tagline}>
                            {lines.map((line, index) => (
                                <span
                                    key={line}
                                    className={classNames(styles.line, styles.lineWide)}
                                    data-reveal="text"
                                    style={revealIndex(5 + index)}
                                >
                                    {line}
                                </span>
                            ))}
                            {(phoneLines ?? lines).map((line, index) => (
                                <span
                                    key={line}
                                    className={classNames(styles.line, styles.linePhone)}
                                    data-reveal="text"
                                    style={revealIndex(5 + index)}
                                >
                                    {line}
                                </span>
                            ))}
                        </h1>
                        <div className={styles.bottom}>
                            <a
                                className={classNames(
                                    styles.scroll,
                                    arrowSwapping && styles.scrollSwapping,
                                )}
                                href={scrollHref}
                                data-reveal="text"
                                style={revealIndex(
                                    5 + Math.max(lines.length, (phoneLines ?? lines).length),
                                )}
                                onMouseEnter={startArrowSwap}
                                onMouseLeave={() => window.clearTimeout(intentRef.current)}
                            >
                                <span className={styles.title}>{scrollLabel}</span>
                                <span className={styles.arrow} aria-hidden="true">
                                    <span className={styles.arrowMover}>
                                        <Icon name="arrow-down" />
                                        <Icon name="arrow-down" />
                                    </span>
                                </span>
                            </a>
                            {(description || credit) && (
                                <div className={styles.intro}>
                                    {description && (
                                        <p
                                            className={styles.description}
                                            data-reveal="text"
                                            style={revealIndex(
                                                6 +
                                                    Math.max(
                                                        lines.length,
                                                        (phoneLines ?? lines).length,
                                                    ),
                                            )}
                                        >
                                            {description}
                                        </p>
                                    )}
                                    {credit && (
                                        <a
                                            className={styles.credit}
                                            href={credit.href}
                                            target="_blank"
                                            rel="noreferrer"
                                            data-reveal
                                            style={revealIndex(
                                                7 +
                                                    Math.max(
                                                        lines.length,
                                                        (phoneLines ?? lines).length,
                                                    ),
                                            )}
                                        >
                                            {credit.label}
                                        </a>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
            {signature && (
                <LogoSignature
                    className={styles.signature}
                    aria-hidden="true"
                    data-reveal
                    style={revealIndex(11)}
                />
            )}
        </section>
    );
};

export default Hero;
