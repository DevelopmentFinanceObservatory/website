'use client';

import { createContext, use, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A slot in the site header that a page fills: the Header marks where it
 * sits among its actions, and a page renders into it with `HeaderSlot`.
 * The content keeps the React context of the page that renders it (the docs
 * layout's sidebar and search state), since it is portalled, not handed to
 * the Header as props. While the slot holds anything, the header takes its
 * phone form below 768 px (Header.module.scss).
 */

type HeaderSlotValue = {
    target: HTMLElement | null;
    setTarget: (element: HTMLElement | null) => void;
};

const HeaderSlotContext = createContext<HeaderSlotValue>({ target: null, setTarget: () => {} });

/** Holds the slot for a Header and the page beside it. */
export const HeaderSlotProvider = ({ children }: { children: ReactNode }) => {
    const [target, setTarget] = useState<HTMLElement | null>(null);

    return <HeaderSlotContext value={{ target, setTarget }}>{children}</HeaderSlotContext>;
};

/** The ref the Header gives the element its slot renders into. */
export const useHeaderSlotRef = (): HeaderSlotValue['setTarget'] =>
    use(HeaderSlotContext).setTarget;

/** Renders `children` in the site header's slot, once the header mounts. */
export const HeaderSlot = ({ children }: { children: ReactNode }) => {
    const { target } = use(HeaderSlotContext);

    return target ? createPortal(children, target) : null;
};
