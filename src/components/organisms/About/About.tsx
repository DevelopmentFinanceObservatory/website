'use client';

import { Fragment, useCallback, useEffect, useRef } from 'react';

import styles from './About.module.scss';
import { startTextNet } from './net';

import CmsText from '@/components/atoms/CmsText/CmsText';
import Hero from '@/components/organisms/Hero/Hero';
import type { AboutCopy, AboutSection, AboutStat } from '@/lib/cms/content';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { revealIndex, useReveal } from '@/hooks/useReveal';

/** A numbered section. Section 03 introduces the figures, so it sets its
 *  text as a lead in place of the column's prose. */
const Section = ({ section, index }: { section: AboutSection; index: number }) => {
    const first = section.standfirst ? 2 : 1;
    const paragraphs = section.body.map((spans, at) => (
        <p
            key={at}
            className={index === 2 ? styles.lead : undefined}
            data-reveal="text"
            style={revealIndex(first + at)}
        >
            <CmsText spans={spans} />
        </p>
    ));

    return (
        <article className={styles.col} data-reveal-group="trigger">
            <span className={styles.step} data-reveal style={revealIndex(0)}>
                {String(index + 1).padStart(2, '0')}
            </span>
            <h2 className={styles.title} data-reveal="text">
                {section.heading}
            </h2>
            {section.standfirst && (
                <h3 className={styles.subtitle} data-reveal="text" style={revealIndex(1)}>
                    {section.standfirst}
                </h3>
            )}
            {index === 2 ? paragraphs : <div className={styles.prose}>{paragraphs}</div>}
        </article>
    );
};

/** A card's heading, a line break between its lines. */
const Lines = ({ lines }: { lines: string[] }) =>
    lines.map((line, index) => (
        <Fragment key={index}>
            {index > 0 && <br />}
            {line}
        </Fragment>
    ));

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A figure's source under its text, while the CMS holds one. */
const Source = ({ stat, reveal }: { stat: AboutStat; reveal?: number }) =>
    stat.source && (
        <p
            className={styles.source}
            {...(reveal === undefined ? {} : { 'data-reveal': 'text', style: revealIndex(reveal) })}
        >
            Source:{' '}
            <a href={stat.source.href} target="_blank" rel="noopener noreferrer">
                {stat.source.label}
            </a>
            , {MONTH.format(new Date(`${stat.source.asOf}T00:00:00Z`))}
        </p>
    );

/**
 * About DFO — the project's own one-pager, rebuilt inside the app.
 *
 * The copy comes from the CMS (`aboutPage`), and the staircase layout from
 * the standalone landing at developmentfinance.org: numbered steps, a narrow
 * column that sits right of centre, and stat panels that step further left
 * the deeper they go. The page keeps that structure and the house
 * typography; the standalone site's own chrome (its rail, footer and
 * newsletter) is dropped, because this page renders inside the app's header
 * and footer, which already carry the same contact and attribution.
 */
const About = ({ copy }: { copy: AboutCopy }) => {
    const sectionRef = useReveal<HTMLElement>();
    const textHostRef = useRef<HTMLDivElement>(null);
    const textCanvasRef = useRef<HTMLCanvasElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    // The rule's own, lagging position — see trackScroll.
    const fillRef = useRef(0);
    const reducedMotion = usePrefersReducedMotion();

    // Both fields run their own rAF loop; the starters hand back the stop.
    // Nothing starts at all when the reader asked for less motion.
    useEffect(() => {
        if (reducedMotion) {
            return;
        }

        if (!textHostRef.current || !textCanvasRef.current || !bodyRef.current) {
            return;
        }

        // The web shows only while the prose is on screen (trackScroll hides it
        // once the prose has passed), so the prose is what the loop watches.
        return startTextNet(textHostRef.current, textCanvasRef.current, bodyRef.current);
    }, [reducedMotion]);

    /**
     * Both the web and the rule belong to the prose, not to the page: they
     * start where the hero ends. The rule is pinned to the prose block's own
     * rect (so it spans exactly that), and the web is pushed a whole hero
     * down and slides up as the hero scrolls away — the landing's own
     * behaviour. Once the prose has passed, the web is hidden so it never
     * shows through the footer.
     */
    const trackScroll = useCallback(() => {
        const section = sectionRef.current;
        const body = bodyRef.current;
        const net = textHostRef.current;

        if (!section || !body) {
            return;
        }

        const rect = body.getBoundingClientRect();
        const viewport = window.innerHeight;

        // Fills between the block's top and bottom passing the screen's middle.
        const travel = rect.height;
        const target =
            travel <= 0 ? 1 : Math.min(Math.max((viewport / 2 - rect.top) / travel, 0), 1);

        // The fill LAGS the scroll rather than tracking it exactly — the
        // landing scrubs it, so the line keeps catching up for a beat after
        // the reader stops. An exponential ease each frame is that, without a
        // tween library.
        fillRef.current += (target - fillRef.current) * 0.06;

        if (Math.abs(target - fillRef.current) < 0.0005) {
            fillRef.current = target;
        }

        section.style.setProperty('--about-progress', `${fillRef.current * 100}%`);
        section.style.setProperty('--about-rule-top', `${rect.top}px`);
        section.style.setProperty('--about-rule-height', `${rect.height}px`);

        if (net) {
            // The prose starts where the hero ends, so its own offset IS the
            // hero's height — no second measurement needed.
            const heroHeight = body.offsetTop || viewport;
            const revealed = Math.min(Math.max(window.scrollY / heroHeight, 0), 1);

            net.style.setProperty('--about-net-offset', `${(1 - revealed) * heroHeight}px`);
            net.style.visibility = rect.bottom > 0 ? 'visible' : 'hidden';
        }
    }, [sectionRef]);

    // Driven by its own frame loop rather than by scroll events: the fill
    // keeps easing toward its target after the reader stops, which is the
    // lag the landing gets from a scrubbed tween.
    useEffect(() => {
        let frame = 0;

        const tick = () => {
            trackScroll();
            frame = requestAnimationFrame(tick);
        };

        tick();

        return () => cancelAnimationFrame(frame);
    }, [trackScroll]);

    const [statA, statB, statC] = copy.stats;
    const [cardA, cardB, cardC] = copy.audiences;

    return (
        <section ref={sectionRef} className={styles.section}>
            {/* The house hero, same as the homepage's — only the copy
                differs. Structure, entrance and the particle mosaic all come
                from that module rather than a second copy of them. */}
            <Hero
                lines={copy.hero.lines}
                phoneLines={copy.hero.phoneLines}
                scrollLabel={copy.hero.scrollLabel}
                scrollHref={copy.hero.scrollHref}
                signature={false}
                titleId="about-title"
            />

            {/* The web sits behind the prose and stays put while the page
                scrolls past it, exactly as on the landing. */}
            <div ref={textHostRef} className={styles.textNet} aria-hidden="true">
                <canvas ref={textCanvasRef} className={styles.textNetCanvas} />
            </div>

            {/* The rule that runs the height of the page, filling as it goes. */}
            <div className={styles.rule} aria-hidden="true" />

            {/* The About hero's button leads to this id (HERO_PAGES in
                src/lib/cms/content.ts). */}
            <div id="about-body" ref={bodyRef} className={styles.body}>
                {copy.sections.slice(0, 3).map((section, index) => (
                    <Section key={index} section={section} index={index} />
                ))}

                {/* The staircase: each panel steps further left than the
                    column above it, so the numbers walk out into the margin. */}
                <div className={styles.panelGroup} data-reveal-group="trigger">
                    <article className={styles.panel} data-reveal style={revealIndex(0)}>
                        <span className={styles.stepSmall}>03/A</span>
                        <p className={styles.stat}>{statA.value}</p>
                        <p className={styles.panelBody}>{statA.description}</p>
                        <Source stat={statA} />
                    </article>
                    <article
                        className={`${styles.panel} ${styles.panelFar}`}
                        data-reveal
                        style={revealIndex(1)}
                    >
                        <span className={styles.stepSmall}>03/B</span>
                        <p className={styles.stat}>{statB.value}</p>
                        <p className={styles.panelBody}>{statB.description}</p>
                        <Source stat={statB} />
                    </article>
                </div>

                <article
                    className={`${styles.panel} ${styles.panelNear}`}
                    data-reveal-group="trigger"
                >
                    <span className={styles.stepSmall} data-reveal style={revealIndex(0)}>
                        03/C
                    </span>
                    <p className={styles.stat} data-reveal style={revealIndex(1)}>
                        {statC.value}
                    </p>
                    <p className={styles.panelBody} data-reveal="text" style={revealIndex(2)}>
                        {statC.description}
                    </p>
                    <Source stat={statC} reveal={3} />
                </article>

                {copy.sections.slice(3).map((section, index) => (
                    <Section key={index} section={section} index={index + 3} />
                ))}

                <div className={styles.panelGroup} data-reveal-group="trigger">
                    <article className={styles.panel} data-reveal style={revealIndex(0)}>
                        <span className={styles.stepSmall}>05/A</span>
                        <h3 className={styles.panelTitle}>
                            <Lines lines={cardA.heading} />
                        </h3>
                        <p className={styles.panelBody}>{cardA.body}</p>
                    </article>
                    <article
                        className={`${styles.panel} ${styles.panelFar}`}
                        data-reveal
                        style={revealIndex(1)}
                    >
                        <span className={styles.stepSmall}>05/B</span>
                        <h3 className={styles.panelTitle}>
                            <Lines lines={cardB.heading} />
                        </h3>
                        <p className={styles.panelBody}>{cardB.body}</p>
                    </article>
                </div>

                <article
                    className={`${styles.panel} ${styles.panelNear}`}
                    data-reveal-group="trigger"
                >
                    <span className={styles.stepSmall} data-reveal style={revealIndex(0)}>
                        05/C
                    </span>
                    <h3 className={styles.panelTitle} data-reveal style={revealIndex(1)}>
                        <Lines lines={cardC.heading} />
                    </h3>
                    <p className={styles.panelBody} data-reveal="text" style={revealIndex(2)}>
                        {cardC.body}
                    </p>
                </article>
            </div>
        </section>
    );
};

export default About;
