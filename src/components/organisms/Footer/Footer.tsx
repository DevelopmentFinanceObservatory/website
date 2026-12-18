'use client';

import classNames from 'classnames';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { type CSSProperties, Fragment, useCallback, useRef } from 'react';

import styles from './Footer.module.scss';

import Button from '@/components/atoms/Button/Button';
import CmsLink from '@/components/atoms/CmsLink/CmsLink';
import TextFill from '@/components/atoms/TextFill/TextFill';
import { useLibraryEnabled } from '@/hooks/useLibraryEnabled';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { revealIndex, useReveal } from '@/hooks/useReveal';
import { useScrollFrame } from '@/hooks/useScrollFrame';
import { enterProgress } from '@/utils/scroll';
import { showPrivacySettings } from '@/lib/consent';
import { isLibraryHref, type SiteCopy } from '@/lib/cms/content';
import { DOCS_LINKS } from '@/lib/docs/nav';
import { IS_SITE } from '@/lib/site';
import Logo from '@/assets/svg/logo.svg';
import WorldMap from '@/components/atoms/WorldMap/WorldMap';

/** The footer's copy from the CMS. */
export type FooterCopy = Pick<
    SiteCopy,
    'nav' | 'attribution' | 'contactEmail' | 'contactHeading' | 'contactLabel' | 'partners'
>;

const Footer = ({ copy }: { copy: FooterCopy }) => {
    const pathname = usePathname();
    const footerRef = useReveal<HTMLElement>(0);
    const dfoRef = useRef<HTMLDivElement>(null);
    const reducedMotion = usePrefersReducedMotion();
    const libraryEnabled = useLibraryEnabled() === true;
    // Each group of the navigation is a column. A `docs` group lists the docs
    // areas and the action row of src/lib/docs/nav (Status is hidden for
    // launch, see src/app/(site)/docs/status/page.tsx).
    const columns = copy.nav.groups
        .map(({ key, label, docs, links }) => ({
            key,
            title: label,
            links: (docs
                ? DOCS_LINKS.map((entry) => ({ ...entry, key: entry.href }))
                : links
            ).filter(
                // The Library shows only while LIBRARY_ENABLED is on.
                (entry) => !isLibraryHref(entry.href) || libraryEnabled,
            ),
        }))
        // A column whose only link is hidden would be a title over nothing.
        .filter((column) => column.links.length > 0);

    // The giant DFO rises from below the fold over the map — the whole
    // wordmark as one piece (17/22 of the logo's viewBox height ≈ the old
    // full-letter travel, expressed as % so the wrapper can carry it).
    const parallax = useCallback(() => {
        const footer = footerRef.current;
        const dfo = dfoRef.current;

        if (!footer || !dfo) {
            return;
        }

        const progress = enterProgress(footer.getBoundingClientRect(), window.innerHeight);

        dfo.style.transform = `translateY(${((1 - progress) * 17 * 100) / 22}%)`;
    }, [footerRef]);

    useScrollFrame(reducedMotion ? null : parallax);

    return (
        <footer
            ref={footerRef}
            className={classNames(styles.footer, IS_SITE && pathname === '/data' && styles.flat)}
            data-nav-dark="true"
        >
            {/* Covers the whole footer at its natural ratio — whatever
                doesn't fit bleeds off the crop (never squashed). */}
            <WorldMap className={styles.mapBg} />
            {/* Two stacked copies: the one underneath carries the stroke,
                the one on top only the fills — its letters cover every
                stroke segment that falls inside the wordmark, so the line
                that remains is one shared outline around the whole DFO. */}
            <div ref={dfoRef} className={styles.dfoWatermark} aria-hidden="true">
                <Logo className={styles.dfoStroke} />
                <Logo className={styles.dfoFill} />
            </div>
            <div className={styles.left}>
                <div className={styles.cta} data-reveal-group="trigger">
                    <p className={styles.heading}>
                        <TextFill text={copy.contactHeading} />
                    </p>
                    <Button
                        className={styles.contact}
                        icon="arrow"
                        data-reveal
                        style={revealIndex(0)}
                        onClick={() => {
                            window.location.href = `mailto:${copy.contactEmail}`;
                        }}
                    >
                        {copy.contactLabel}
                    </Button>
                </div>
                <div className={styles.attribution} data-reveal-group="trigger">
                    <p className={styles.attributionText} data-reveal="text" style={revealIndex(0)}>
                        {copy.attribution.map((span, index) =>
                            span.href ? (
                                <a
                                    key={index}
                                    href={span.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {span.text}
                                </a>
                            ) : (
                                <Fragment key={index}>{span.text}</Fragment>
                            ),
                        )}
                    </p>
                    {copy.partners.length > 0 && (
                        <ul className={styles.funders} data-reveal style={revealIndex(1)}>
                            {copy.partners.map(({ key, href, logo }) => (
                                <li key={key}>
                                    <a href={href} target="_blank" rel="noopener noreferrer">
                                        {/* unoptimized: /cms-images serves it cut and
                                            scaled by Sanity, and the optimiser
                                            refuses SVG. */}
                                        <Image
                                            src={logo.src}
                                            alt={logo.alt}
                                            width={logo.width}
                                            height={logo.height}
                                            style={
                                                {
                                                    '--logo-width': logo.width,
                                                    '--logo-height': logo.height,
                                                } as CSSProperties
                                            }
                                            unoptimized
                                        />
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
            <div className={styles.right}>
                <nav className={styles.columns} aria-label="Footer" data-reveal-group="trigger">
                    {columns.map(({ key, title, links }, index) => (
                        <div
                            key={key}
                            className={styles.column}
                            data-reveal
                            style={revealIndex(index)}
                        >
                            <p className={styles.columnTitle}>{title}</p>
                            <ul className={styles.columnLinks}>
                                {links.map((entry) => (
                                    <li key={entry.key}>
                                        <CmsLink href={entry.href}>{entry.label}</CmsLink>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </nav>
                <div className={styles.policies} data-reveal="text">
                    {copy.nav.legal.map(({ key, label, href }) => (
                        <CmsLink key={key} href={href}>
                            {label}
                        </CmsLink>
                    ))}
                    <button type="button" onClick={showPrivacySettings}>
                        Privacy settings
                    </button>
                </div>
            </div>
        </footer>
    );
};

export default Footer;
