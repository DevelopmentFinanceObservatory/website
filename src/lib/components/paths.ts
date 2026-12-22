export const COMPONENT_ID = /^comp_[0-9A-HJKMNP-TV-Z]{26}$/;
const LEGACY_ID = /^(?:cmp_[0-9A-HJKMNP-TV-Z]{26}|[A-Za-z0-9]{8})$/;

export const componentPath = (id: string): string => `/v2/components/${encodeURIComponent(id)}`;

export const legacyComponentId = (id: string): boolean => LEGACY_ID.test(id);

/** The drawing of a component revision on its recorded version, a first-party read. */
export const componentDrawingPath = (id: string): string =>
    `/internal/presentation/components/${encodeURIComponent(id)}/drawing`;

/** The exact saved drawing of a card mapped from v1, in the card format, a first-party read. */
export const legacyDrawingPath = (id: string): string =>
    `/internal/presentation/components/${encodeURIComponent(id)}/legacy`;

export const componentCsvHref = (id: string, revision?: number): string =>
    `${componentPath(id)}?${new URLSearchParams({
        format: 'csv',
        ...(revision === undefined ? {} : { revision: String(revision) }),
    })}`;

type SharedDrawingArgs = [
    page: { id: string; revision: number },
    item: { id: string; revision: number },
    version: string,
    slot?: number,
];

const sharedComponentHref = (
    file: 'data.csv' | 'download',
    ...[page, item, version, slot]: SharedDrawingArgs
): string =>
    `/s/${encodeURIComponent(page.id)}/${file}?${new URLSearchParams({
        page_revision: String(page.revision),
        component_id: item.id,
        revision: String(item.revision),
        content_version: version,
        ...(slot === undefined ? {} : { slot: String(slot) }),
    })}`;

export const sharedComponentCsvHref = (...args: SharedDrawingArgs): string =>
    sharedComponentHref('data.csv', ...args);

export const sharedComponentBundleHref = (...args: SharedDrawingArgs): string =>
    sharedComponentHref('download', ...args);

export const componentPagesEnabled = (): boolean => process.env.V2_COMPONENTS_ENABLED === 'true';

export const componentBundleHref = (id: string, revision: number, version?: string): string =>
    `/s/${encodeURIComponent(id)}/download?${new URLSearchParams({
        revision: String(revision),
        ...(version === undefined ? {} : { version }),
    })}`;
