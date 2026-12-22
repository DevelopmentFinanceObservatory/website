// A graph door's url field can hold any text. Link it only when it starts with http: or https:.
export const httpOnly = (value: string | null | undefined): string | undefined =>
    value && /^https?:/.test(value) ? value : undefined;

// Chart coordinates carry a `dcid:` prefix the path can't take (a colon).
export const cleanDcid = (dcid: string): string => dcid.replace(/^dcid:/, '');

// A source page's path, the form the sitemap lists and the page's canonical link takes. A '#',
// '?' or '%' in the dcid is escaped, so it stays part of the path; the rest is left as it is.
export const sourcePath = (dcid: string): string =>
    `/data/sources/${cleanDcid(dcid).replace(/[#?%]/g, encodeURIComponent)}`;
