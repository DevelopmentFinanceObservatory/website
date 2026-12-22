import { type StringInputProps, type TitledListValue, useFormValue } from 'sanity';

import { heroRuleOf, isLibraryHref, SITE_PAGES } from './limits';

const option = ({ path, title }: (typeof SITE_PAGES)[number]): TitledListValue<string> => ({
    title: `${title} (${path})`,
    value: path,
});

const PAGES = SITE_PAGES.map(option);

// A link outside a menu group, and a hero button, cannot lead to the Library.
const PAGES_BUT_LIBRARY = SITE_PAGES.filter(({ path }) => !isLibraryHref(path)).map(option);

/** Sanity's own input for the field, as a list to pick from. */
const picked = (props: StringInputProps, list: TitledListValue<string>[]) =>
    props.renderDefault({
        ...props,
        schemaType: {
            ...props.schemaType,
            options: { ...props.schemaType.options, list, layout: 'dropdown' },
        },
    });

/** The input of a link's address: a page of the site picked from
 *  SITE_PAGES, or the address of another website, typed, for a link that
 *  leads to one. */
export const linkAddressInput = (inGroup: boolean) => {
    const pages = inGroup ? PAGES : PAGES_BUT_LIBRARY;

    return function LinkAddressInput(props: StringInputProps) {
        const kind = useFormValue([...props.path.slice(0, -1), 'kind']);

        return kind === 'url' ? props.renderDefault(props) : picked(props, pages);
    };
};

/** A hero button's target, picked from its page's anchors and the pages of
 *  the site other than the Library (HERO_PAGES). */
export const HeroTargetInput = (props: StringInputProps) => {
    const type = useFormValue(['_type']);
    const anchors = typeof type === 'string' ? (heroRuleOf(type)?.anchors ?? []) : [];

    return picked(props, [
        ...anchors.map((anchor) => ({
            title: `The first section of this page (${anchor})`,
            value: anchor,
        })),
        ...PAGES_BUT_LIBRARY,
    ]);
};
