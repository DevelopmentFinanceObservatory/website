/** In UTC so a server and a reader agree. */
export const formatDate = (date: Date | null): string =>
    date
        ? date.toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
          })
        : '—';

/** Takes an ISO string, as a JSON route returns it. */
export const formatIsoDate = (iso: string | null): string => formatDate(iso ? new Date(iso) : null);

/** `dfo_k_RCd…Qjsd`, or the start alone for a key made before tails were kept. */
export const keySnippet = (start: string | null, tail: string | null): string =>
    start ? `${start}…${tail ?? ''}` : '—';
