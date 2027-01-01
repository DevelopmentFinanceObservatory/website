'use client';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import classNames from 'classnames';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';

import styles from './Header.module.scss';

import Button from '@/components/atoms/Button/Button';
import Icon from '@/components/atoms/Icon/Icon';
import AccountMenu from '@/components/molecules/AccountMenu/AccountMenu';
import { useScrollFrame } from '@/hooks/useScrollFrame';
import { useSiteNavigate } from '@/hooks/useSiteNavigate';
import { isDocsHref } from '@/lib/docs/href';
import { DOCS_MENU, DOCS_MENU_ACTION } from '@/lib/docs/nav';
import { IS_SITE, siteHref } from '@/lib/site';
import Logo from '@/assets/svg/logo.svg';

// "Data" in the nav is the Sources page, since search is behind Get Data and the prompt. The tab
// reads as current on every /data/* page.
type NavMenuEntry = { label: string; href: string };

const navItems: {
    label: string;
    href: string;
    section?: string;
    menu: NavMenuEntry[];
    action?: NavMenuEntry;
}[] = [
    {
        label: 'Data',
        href: '/data/sources',
        section: '/data',
        // Coverage is left out of both menus until it is built. The footer's Data column has the
        // same entries, and also lists Studio, and Library while LIBRARY_ENABLED is on.
        menu: [
            { label: 'Sources', href: '/data/sources' },
            { label: 'Roadmap', href: '/data/roadmap' },
        ],
        action: { label: 'Get Data', href: '/data' },
    },
    {
        label: 'Docs',
        href: '/docs',
        section: '/docs',
        // The static list in `lib/docs/nav`, which the docs repository's `required-pages.yaml`
        // guarantees. Status is hidden for launch (`src/app/(site)/docs/status/page.tsx`).
        menu: DOCS_MENU,
        action: DOCS_MENU_ACTION,
    },
];

type IndicatorPosition = { left: number; width: number };

const INDICATOR_STRETCH_MS = 220;

export type HeaderProps = {
    variant?: 'site' | 'studio';
    title?: string;
    titleEditable?: boolean;
    onEditTitle?: () => void;
    onBack?: () => void;
    back?: boolean;
    account?: boolean;
    fixed?: boolean;
    children?: React.ReactNode;
    titleAfter?: React.ReactNode;
    tools?: React.ReactNode;
};

const Header = ({
    variant = 'site',
    title,
    titleEditable,
    onEditTitle,
    onBack,
    back = true,
    account = true,
    fixed = false,
    children,
    titleAfter,
    tools,
}: HeaderProps) => {
    const studio = variant === 'studio';
    const pathname = usePathname();
    // Null in the prototypes app, whose pages are none of the menu's.
    const sitePath = IS_SITE ? pathname : null;
    const isCurrent = (href: string) => {
        const section = navItems.find((item) => item.href === href)?.section ?? href;

        return sitePath === section || (sitePath?.startsWith(`${section}/`) ?? false);
    };
    const navigate = useSiteNavigate();

    const headerRef = useRef<HTMLElement>(null);
    const navRef = useRef<HTMLElement>(null);

    // Touch has no hover, so a tap on the label toggles instead.
    const [openNav, setOpenNav] = useState<string | null>(null);
    const [openSection, setOpenSection] = useState<string | null>(null);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting UI state on a route change is the effect's whole job
        setOpenNav(null);
    }, [pathname]);

    useEffect(() => {
        if (!openNav) {
            return;
        }

        const onPress = (event: PointerEvent) => {
            if (!navRef.current?.contains(event.target as Node)) {
                setOpenNav(null);
            }
        };
        const onScroll = () => setOpenNav(null);

        document.addEventListener('pointerdown', onPress);
        window.addEventListener('scroll', onScroll, { passive: true });

        return () => {
            document.removeEventListener('pointerdown', onPress);
            window.removeEventListener('scroll', onScroll);
        };
    }, [openNav]);

    // Measured, since wrapping depends on the viewport as well as the text length.
    const titleRef = useRef<HTMLParagraphElement>(null);
    const [titleWrapped, setTitleWrapped] = useState(false);

    useEffect(() => {
        const el = titleRef.current;

        if (!el) {
            return;
        }

        let raf = 0;
        const measure = () => {
            el.classList.remove(styles.studioTitleWrapped!);

            const oneLine = parseFloat(getComputedStyle(el).lineHeight) * 1.5;
            const wraps = el.scrollHeight > oneLine;

            if (wraps) {
                el.classList.add(styles.studioTitleWrapped!);
            }

            setTitleWrapped(wraps);
        };
        const queue = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(measure);
        };
        const observer = new ResizeObserver(queue);

        queue();
        observer.observe(el);
        window.addEventListener('resize', queue);

        return () => {
            cancelAnimationFrame(raf);
            observer.disconnect();
            window.removeEventListener('resize', queue);
        };
    }, [title]);
    const indicatorRef = useRef<IndicatorPosition | null>(null);
    const [indicator, setIndicator] = useState<IndicatorPosition | null>(null);
    const [indicatorVisible, setIndicatorVisible] = useState(false);
    const [indicatorSnap, setIndicatorSnap] = useState(false);
    const [darkTheme, setDarkTheme] = useState(false);
    const [hidden, setHidden] = useState(false);
    const [menuInstant, setMenuInstant] = useState(false);
    const lastScrollRef = useRef(0);

    const themeProbe = useCallback(() => {
        const probeY = (headerRef.current?.offsetHeight ?? 0) / 2;
        const sections = document.querySelectorAll<HTMLElement>('[data-nav-dark]');
        const dark = Array.from(sections).some((section) => {
            const rect = section.getBoundingClientRect();

            return rect.top <= probeY && rect.bottom >= probeY;
        });

        setDarkTheme(dark);
        // Re-run on route change: sections under the nav differ per page.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname]);

    // Hides on scroll down and shows on scroll up, with a small hysteresis so that jitters do not
    // flip it. The studio bar is static and does neither, unless it is `fixed`, which hides and
    // shows but never probes.
    const scrollFrame = useCallback(() => {
        if (studio && !fixed) {
            return;
        }

        if (!studio) {
            themeProbe();
        }

        const y = window.scrollY;
        const delta = y - lastScrollRef.current;
        lastScrollRef.current = y;

        if (y < 80 || delta < -2) {
            setHidden(false);
        } else if (delta > 2) {
            setHidden(true);
        }
    }, [themeProbe, studio, fixed]);

    useScrollFrame(scrollFrame);

    // Global CSS hook: sticky elements offset by the header move with the hide/show transition.
    useEffect(() => {
        document.documentElement.toggleAttribute('data-nav-hidden', hidden);
    }, [hidden]);

    // Scroll frames alone miss sections that mount after navigation (Suspense, client-only pages),
    // so this probes again whenever the document's structure changes.
    useEffect(() => {
        if (studio) {
            return;
        }

        let frame = 0;

        const observer = new MutationObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(themeProbe);
        });

        observer.observe(document.body, { childList: true, subtree: true });

        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [themeProbe, studio]);

    const applyIndicator = useCallback((position: IndicatorPosition | null) => {
        indicatorRef.current = position;
        setIndicator(position);
    }, []);

    const measureIndicator = useCallback((): IndicatorPosition | null => {
        const nav = navRef.current;
        const active = nav?.querySelector<HTMLAnchorElement>('[aria-current="page"]');

        if (!nav || !active) {
            return null;
        }

        // Fixed 14px, so that it keeps its size on every screen like the hover underline. Measured
        // from rects, since the links sit inside positioned `.navItem` wrappers and `offsetLeft`
        // would be relative to those.
        return {
            left: active.getBoundingClientRect().left - nav.getBoundingClientRect().left,
            width: 14,
        };
    }, []);

    useEffect(() => {
        let settle: number | undefined;
        let unsnap: number | undefined;

        const update = () => {
            const target = measureIndicator();
            const previous = indicatorRef.current;

            if (!target) {
                // Keeps the last position, so that the line does not jump while hiding.
                indicatorRef.current = null;
                setIndicatorVisible(false);
            } else if (previous) {
                const left = Math.min(previous.left, target.left);
                const right = Math.max(previous.left + previous.width, target.left + target.width);

                setIndicatorVisible(true);
                applyIndicator({ left, width: right - left });
                settle = window.setTimeout(() => applyIndicator(target), INDICATOR_STRETCH_MS);
            } else {
                setIndicatorSnap(true);
                setIndicatorVisible(true);
                applyIndicator(target);
                unsnap = window.requestAnimationFrame(() => setIndicatorSnap(false));
            }
        };

        const frame = window.requestAnimationFrame(update);

        return () => {
            window.cancelAnimationFrame(frame);

            if (unsnap) {
                window.cancelAnimationFrame(unsnap);
            }

            window.clearTimeout(settle);
        };
    }, [pathname, applyIndicator, measureIndicator]);

    useEffect(() => {
        const remeasure = () => {
            const position = measureIndicator();

            if (position && indicatorRef.current) {
                applyIndicator(position);
            }
        };

        window.addEventListener('resize', remeasure);
        document.fonts.ready.then(remeasure);

        return () => window.removeEventListener('resize', remeasure);
    }, [applyIndicator, measureIndicator]);

    if (studio) {
        return (
            <header
                ref={headerRef}
                className={classNames(
                    styles.header,
                    styles.studio,
                    fixed && styles.studioFixed,
                    fixed && hidden && styles.hidden,
                )}
            >
                <div className={styles.studioLeft}>
                    {back &&
                        (onBack ? (
                            <button
                                type="button"
                                className={styles.back}
                                aria-label="Back to Studio"
                                onClick={onBack}
                            >
                                <Icon name="arrow" className={styles.backIcon} />
                            </button>
                        ) : (
                            <Link
                                href={siteHref('/')}
                                className={styles.back}
                                aria-label="Back to DFO"
                            >
                                <Icon name="arrow" className={styles.backIcon} />
                            </Link>
                        ))}
                    <Link href={siteHref('/')} className={styles.logo} aria-label="DFO — home">
                        <Logo />
                    </Link>
                    <span className={styles.studioDivider} aria-hidden="true" />
                    <p
                        ref={titleRef}
                        className={classNames(
                            styles.studioTitle,
                            titleWrapped && styles.studioTitleWrapped,
                            titleAfter !== undefined && styles.studioTitleHeld,
                        )}
                        title={title}
                    >
                        {title ?? 'Studio'}
                        {titleEditable && (
                            <button
                                type="button"
                                className={styles.editTitle}
                                aria-label="Rename"
                                onClick={onEditTitle}
                            >
                                <Icon name="edit-title" />
                            </button>
                        )}
                    </p>
                    {titleAfter}
                </div>
                <div className={styles.actions}>
                    {tools && <span className={styles.tools}>{tools}</span>}
                    {children}
                    {children && account && <span className={styles.divider} aria-hidden="true" />}
                    {account && <AccountMenu className={styles.account} />}
                </div>
            </header>
        );
    }

    return (
        <header
            ref={headerRef}
            className={classNames(styles.header, darkTheme && styles.dark, hidden && styles.hidden)}
        >
            {/* Non-modal (the modal variant locks the page on touch). */}
            <DropdownMenu.Root
                modal={false}
                onOpenChange={(open) => {
                    if (open) {
                        setMenuInstant(false);
                        setOpenSection(null);
                    }
                }}
            >
                <DropdownMenu.Trigger asChild>
                    <button type="button" className={styles.menuTrigger} aria-label="Menu">
                        <Icon name="menu" />
                    </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content
                    className={classNames(styles.menuContent, menuInstant && styles.menuInstant)}
                    align="start"
                    sideOffset={8}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                >
                    {[
                        { label: 'Get Data', href: '/data' },
                        { label: 'Open Studio', href: '/studio' },
                    ].map(({ label, href }) => (
                        <DropdownMenu.Item key={href} asChild onSelect={() => setMenuInstant(true)}>
                            <Link href={siteHref(href)} className={styles.menuItem}>
                                {label}
                            </Link>
                        </DropdownMenu.Item>
                    ))}
                    <DropdownMenu.Separator className={styles.menuSeparator} />
                    {/* The actions above already cover Get Data and Open Studio, so only the plain
                        rows repeat here. */}
                    {navItems.map(({ label, href, menu }) => (
                        <Fragment key={href}>
                            <button
                                type="button"
                                className={classNames(
                                    styles.menuSection,
                                    openSection === href && styles.menuSectionOpen,
                                )}
                                aria-expanded={openSection === href}
                                onClick={() =>
                                    setOpenSection((prev) => (prev === href ? null : href))
                                }
                            >
                                {label}
                                <Icon name="chevron-down" />
                            </button>
                            {/* The grid-rows change (0fr → 1fr) animates the unfold without
                                measuring heights. `inert` keeps the folded rows out of focus
                                order. */}
                            <div
                                className={classNames(
                                    styles.menuSub,
                                    openSection === href && styles.menuSubOpen,
                                )}
                                inert={openSection !== href}
                            >
                                <div className={styles.menuSubInner}>
                                    {menu.map((entry) => (
                                        <DropdownMenu.Item
                                            key={entry.href}
                                            asChild
                                            onSelect={() => setMenuInstant(true)}
                                        >
                                            <Link
                                                href={siteHref(entry.href)}
                                                prefetch={
                                                    isDocsHref(entry.href) ? false : undefined
                                                }
                                                className={classNames(
                                                    styles.menuItem,
                                                    styles.menuItemSub,
                                                )}
                                                aria-current={
                                                    sitePath === entry.href ? 'page' : undefined
                                                }
                                            >
                                                {entry.label}
                                            </Link>
                                        </DropdownMenu.Item>
                                    ))}
                                </div>
                            </div>
                        </Fragment>
                    ))}
                </DropdownMenu.Content>
            </DropdownMenu.Root>
            <nav ref={navRef} className={styles.nav} aria-label="Main">
                {navItems.map(({ label, href, menu, action }) => (
                    <span
                        key={href}
                        className={styles.navItem}
                        data-open={openNav === href || undefined}
                    >
                        {/* No link: the section labels only unfold their dropdowns, on hover or on
                            tap. `aria-current` still drives the indicator. */}
                        <span
                            className={styles.link}
                            aria-current={isCurrent(href) ? 'page' : undefined}
                            onClick={() => {
                                if (window.matchMedia('(hover: none)').matches) {
                                    setOpenNav((prev) => (prev === href ? null : href));
                                }
                            }}
                        >
                            {label}
                        </span>
                        <div className={styles.navMenu} aria-label={`${label} submenu`}>
                            {[...menu, ...(action ? [action] : [])].map((entry, index) => (
                                <Link
                                    key={entry.href}
                                    href={siteHref(entry.href)}
                                    prefetch={isDocsHref(entry.href) ? false : undefined}
                                    className={styles.navMenuItem}
                                    style={{ '--i': index } as React.CSSProperties}
                                    data-current={sitePath === entry.href || undefined}
                                    onClick={() => setOpenNav(null)}
                                >
                                    <span className={styles.navMenuLabel}>{entry.label}</span>
                                    <span className={styles.navMenuArrow} aria-hidden="true">
                                        <Icon name="arrow" />
                                    </span>
                                </Link>
                            ))}
                        </div>
                    </span>
                ))}
                <span
                    className={classNames(
                        styles.indicator,
                        indicatorVisible && styles.visible,
                        indicatorSnap && styles.snap,
                    )}
                    style={indicator ?? undefined}
                    aria-hidden="true"
                />
            </nav>
            <Link href={siteHref('/')} className={styles.logo} aria-label="DFO — home">
                <Logo />
            </Link>
            <div className={styles.actions}>
                <Button onClick={() => navigate('/data')}>Get Data</Button>
                <Button variant="dark" icon="arrow" wide onClick={() => navigate('/studio')}>
                    Open Studio
                </Button>
                <span className={styles.divider} aria-hidden="true" />
                <AccountMenu className={styles.account} />
            </div>
        </header>
    );
};

export default Header;
