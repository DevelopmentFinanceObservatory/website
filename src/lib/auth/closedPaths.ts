/**
 * No page needs a provider token in the browser. Better Auth checks `disabledPaths` only in its
 * HTTP router, so server code keeps `auth.api`.
 */
export const TOKEN_PATHS: readonly string[] = [
    '/get-access-token',
    '/refresh-token',
    '/account-info',
];
