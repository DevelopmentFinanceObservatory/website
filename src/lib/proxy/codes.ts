/**
 * A problem document's `type` is root-relative (`/codes/…`), so it resolves against the site's
 * host.
 */

// `.` and `..` would resolve out of the path segment after /codes/.
const CODE = /^[a-z][a-z0-9_]*$/;

export const codeTarget = (apiBase: string, code: string, search: string): string | null =>
    CODE.test(code) ? `${apiBase}/codes/${code}${search}` : null;
