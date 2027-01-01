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
 * The frame of a stepped figure, and the only code it ships to the browser. Until it hydrates, the
 * page shows `fallback`, the plain numbered list. A button's name has its step's `text`, so the
 * sentences beside the buttons are inert and hidden from assistive technology.
 * The end of the current square's CSS fill animation advances the step, so that pausing the
 * animation also pauses the clock. Under reduced motion the steps start paused. The live region
 * speaks only after a step chosen by hand.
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

        // In view once half the drawing shows, or, in a window less than twice the drawing's
        // height, once the drawing fills half the window.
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
