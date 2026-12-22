'use client';

import {
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type ReactNode,
} from 'react';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

const subscribeToNothing = () => () => {};

const subscribeToMotion = (onChange: () => void) => {
    const query = window.matchMedia(REDUCED_MOTION);

    query.addEventListener('change', onChange);

    return () => query.removeEventListener('change', onChange);
};

const subscribeToVisibility = (onChange: () => void) => {
    document.addEventListener('visibilitychange', onChange);

    return () => document.removeEventListener('visibilitychange', onChange);
};

/**
 * The frame of a stepped figure (DocsFigure), and the only code it ships to
 * the browser. Before it hydrates, and without JavaScript, the page shows the
 * whole figure and `fallback`, the plain numbered list. Once hydrated it
 * shows a step selector: one square button per step, a pause button, and
 * each step's sentence. A button's name carries its step's plain `text`, so
 * the sentences shown beside the buttons are inert: hidden from assistive
 * technology and holding nothing to focus. The chosen step is `data-at` on
 * the figure's SVGs, whose own rules draw that step's parts in full ink and
 * mute the rest.
 *
 * The steps advance on their own while at least half the drawing is in view
 * and the tab is visible. The current step's square fills over the dwell
 * time, and the end of that fill's CSS animation advances the step, so the
 * fill and the clock stay one thing and pausing the animation pauses both.
 * Choosing a square pauses the steps; under reduced motion they start paused.
 * The live region speaks only after a step chosen by hand. The styles are in
 * docs.css and in the SVG files.
 */
const DocsFigureSteps = ({
    graphic,
    steps,
    fallback,
    caption,
}: {
    graphic: ReactNode;
    steps: { content: ReactNode; text: string }[];
    fallback: ReactNode;
    caption?: ReactNode;
}) => {
    const root = useRef<HTMLElement>(null);
    const hydrated = useSyncExternalStore(
        subscribeToNothing,
        () => true,
        () => false,
    );
    const reducedMotion = useSyncExternalStore(
        subscribeToMotion,
        () => window.matchMedia(REDUCED_MOTION).matches,
        () => false,
    );
    const tabHidden = useSyncExternalStore(
        subscribeToVisibility,
        () => document.hidden,
        () => false,
    );
    const [at, setAt] = useState(1);
    // Null until the reader presses a button. While null, the steps play
    // unless the reader asks for reduced motion.
    const [chosenPlaying, setChosenPlaying] = useState<boolean | null>(null);
    const [inView, setInView] = useState(false);
    const [announcement, setAnnouncement] = useState('');

    const playing = chosenPlaying ?? !reducedMotion;
    const running = hydrated && playing && inView && !tabHidden;
    const next = (at % steps.length) + 1;

    useEffect(() => {
        const drawing = root.current?.querySelector('[data-graphic]');

        if (!drawing) {
            return;
        }

        // In view once half the drawing shows, or, in a window less than twice
        // the drawing's height, once the drawing fills half the window.
        const observer = new IntersectionObserver(
            ([entry]) => {
                if (!entry) {
                    return;
                }

                const shown = entry.intersectionRect.height;
                const viewport = entry.rootBounds?.height ?? innerHeight;
                const needed = Math.min(entry.boundingClientRect.height, viewport) / 2;

                // The browser can report a crossing just below it.
                setInView(entry.isIntersecting && shown >= needed - 1);
            },
            { threshold: Array.from({ length: 21 }, (_, index) => index / 20) },
        );

        observer.observe(drawing);

        return () => observer.disconnect();
    }, []);

    // The width from the figure's left edge to the window's right edge, which
    // the side-by-side layout in docs.css may fill.
    useEffect(() => {
        const figure = root.current;

        if (!figure) {
            return;
        }

        const measure = () => {
            const left = figure.getBoundingClientRect().left;

            figure.style.setProperty(
                '--fig-room',
                `${document.documentElement.clientWidth - left}px`,
            );
        };

        measure();
        window.addEventListener('resize', measure);

        return () => window.removeEventListener('resize', measure);
    }, []);

    useEffect(() => {
        const svgs = hydrated
            ? [...(root.current?.querySelectorAll('[data-graphic] svg') ?? [])]
            : [];

        for (const svg of svgs) {
            svg.setAttribute('data-at', String(at));
        }
    }, [hydrated, at]);

    // Transitions start a frame after the first state, so it appears without one.
    useEffect(() => {
        const svgs = hydrated
            ? [...(root.current?.querySelectorAll('[data-graphic] svg') ?? [])]
            : [];

        if (svgs.length === 0) {
            return;
        }

        const frame = requestAnimationFrame(() => {
            for (const svg of svgs) {
                svg.setAttribute('data-live', '');
            }
        });

        return () => {
            cancelAnimationFrame(frame);

            for (const svg of svgs) {
                svg.removeAttribute('data-at');
                svg.removeAttribute('data-live');
            }
        };
    }, [hydrated]);

    const choose = (step: number) => {
        setAt(step);
        setChosenPlaying(false);
        setAnnouncement(`Step ${step}: ${steps[step - 1]?.text ?? ''}`);
    };

    if (!hydrated) {
        return (
            <figure ref={root} className="docs-figure">
                <div className="docs-figure-run">
                    {graphic}
                    {fallback}
                </div>
                {caption}
            </figure>
        );
    }

    return (
        <figure
            ref={root}
            className="docs-figure"
            data-figure-steps
            data-running={running ? '' : undefined}
        >
            <div className="docs-figure-run">
                {graphic}
                <div className="docs-figure-steps" role="group" aria-label="Steps of the figure">
                    <div className="docs-figure-squares">
                        {steps.map(({ text }, index) => {
                            const step = index + 1;

                            return (
                                <button
                                    key={step}
                                    type="button"
                                    className="docs-figure-step"
                                    style={{ '--fig-step': step } as CSSProperties}
                                    aria-current={step === at ? 'step' : undefined}
                                    onClick={() => choose(step)}
                                >
                                    <span className="docs-figure-box" aria-hidden="true">
                                        {step === at && (
                                            <span
                                                key={at}
                                                className="docs-figure-fill"
                                                onAnimationEnd={() => setAt(next)}
                                            />
                                        )}
                                    </span>
                                    <span className="docs-figure-hidden">
                                        Step {step}: {text}
                                    </span>
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            className="docs-figure-toggle"
                            aria-label={playing ? 'Pause steps' : 'Play steps'}
                            onClick={() => setChosenPlaying(!playing)}
                        >
                            <span className="docs-figure-box" aria-hidden="true">
                                <svg viewBox="0 0 10 10" className="docs-figure-icon">
                                    {playing ? (
                                        <path d="M3 2.5v5M7 2.5v5" />
                                    ) : (
                                        <path d="M3.25 2.25 7.75 5 3.25 7.75Z" data-fill />
                                    )}
                                </svg>
                            </span>
                        </button>
                    </div>
                    <div className="docs-figure-sentences">
                        {steps.map(({ content }, index) => {
                            const step = index + 1;

                            return (
                                <p
                                    key={step}
                                    className="docs-figure-sentence"
                                    style={{ '--fig-step': step } as CSSProperties}
                                    data-current={step === at ? '' : undefined}
                                    inert
                                >
                                    {content}
                                </p>
                            );
                        })}
                    </div>
                </div>
                <div className="docs-figure-hidden" aria-live="polite">
                    {announcement}
                </div>
            </div>
            {caption}
        </figure>
    );
};

export default DocsFigureSteps;
