// A graph `url` field can have any text, so only http: and https: are linked.
export const httpOnly = (value: string | null | undefined): string | undefined =>
    value && /^https?:/.test(value) ? value : undefined;

// Chart coordinates have a `dcid:` prefix, whose colon the path cannot take.
export const cleanDcid = (dcid: string): string => dcid.replace(/^dcid:/, '');

// The form the sitemap lists and the canonical link takes. A '#', '?' or '%' in the dcid is
// escaped, so it stays part of the path.
export const sourcePath = (dcid: string): string =>
    `/data/sources/${cleanDcid(dcid).replace(/[#?%]/g, encodeURIComponent)}`;
