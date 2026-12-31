/** A page's or slot's CSV file. */
export const SHARE_CSV_PATH = /^\/s\/[^/]+\/data\.csv$/;

/** `answer` readable from any origin. The wildcard keeps a browser from sending credentials, so a
 *  page elsewhere reads what a signed-out visitor does. */
export const publicCsv = (answer: Response): Response => {
    const headers = new Headers(answer.headers);

    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Expose-Headers', 'Link, Retry-After');

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};
