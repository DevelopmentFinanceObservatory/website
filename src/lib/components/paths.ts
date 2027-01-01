export const COMPONENT_ID = /^comp_[0-9A-HJKMNP-TV-Z]{26}$/;
export const LEGACY_CARD_ID = /^cmp_[0-9A-HJKMNP-TV-Z]{26}$/;
const LEGACY_SHARE_ID = /^[A-Za-z0-9]{8}$/;

export const componentPath = (id: string): string => `/v2/components/${encodeURIComponent(id)}`;

/** The 8 characters an address can name a page by, in place of its id. A v1 share's id is as long. */
export const shareCodeOf = (value: unknown): string | null =>
    typeof value === 'string' && LEGACY_SHARE_ID.test(value) ? value : null;

/** Share path `pathname`, a page's or one of its files', with `id` in place of the id it has. */
export const shareUnder = (pathname: string, id: string): string =>
    pathname.replace(/^(\/(?:s|embed|api\/share)\/)[^/]+/, `$1${id}`);

export const legacyComponentId = (id: string): boolean =>
    LEGACY_CARD_ID.test(id) || LEGACY_SHARE_ID.test(id);

/** The drawing of a component revision on its recorded version, a first-party read. */
export const componentDrawingPath = (id: string): string =>
    `/internal/presentation/components/${encodeURIComponent(id)}/drawing`;

/** The exact original card drawing, a first-party read. */
export const legacyDrawingPath = (id: string): string =>
    `/internal/presentation/components/${encodeURIComponent(id)}/legacy`;

export const legacyDrawingDataPath = (id: string): string => `${legacyDrawingPath(id)}/data`;

export const savedRevision = (value: string | null): number | undefined => {
    if (value === null || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;

    const revision = Number(value);

    return revision <= 2_147_483_647 ? revision : undefined;
};

export const componentCsvHref = (id: string, revision?: number): string =>
    `${componentPath(id)}?${new URLSearchParams({
        format: 'csv',
        ...(revision === undefined ? {} : { revision: String(revision) }),
    })}`;

type SharedDrawingArgs = [
    page: { id: string; shareCode?: string | null; revision: number },
    item: { id: string; revision: number },
    version: string,
    slot?: number,
];

const sharedComponentHref = (
    file: 'data.csv' | 'download',
    [page, item, version, slot]: SharedDrawingArgs,
    format?: string,
): string =>
    `/s/${encodeURIComponent(page.shareCode ?? page.id)}/${file}?${new URLSearchParams({
        page_revision: String(page.revision),
        component_id: item.id,
        revision: String(item.revision),
        content_version: version,
        ...(slot === undefined ? {} : { slot: String(slot) }),
        ...(format === undefined ? {} : { format }),
    })}`;

export const sharedComponentCsvHref = (...args: SharedDrawingArgs): string =>
    sharedComponentHref('data.csv', args);

export const sharedComponentBundleHref = (...args: SharedDrawingArgs): string =>
    sharedComponentHref('download', args);

/** The `format` file of the version a shared drawing is on, alone. */
export const sharedComponentFileHref = (format: string, ...args: SharedDrawingArgs): string =>
    sharedComponentHref('download', args, format);

export const componentPagesEnabled = (): boolean => process.env.V2_COMPONENTS_ENABLED === 'true';

/** The file of the dataset version behind a component revision: the version's bundle, or in `format`
 *  that file alone. */
export const componentFileHref = (id: string, revision: number, format?: string): string =>
    `/s/${encodeURIComponent(id)}/download?${new URLSearchParams({
        revision: String(revision),
        ...(format === undefined ? {} : { format }),
    })}`;
