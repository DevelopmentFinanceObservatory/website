import 'server-only';

import { NextResponse, type NextRequest } from 'next/server.js';

import { refuseCrossOrigin } from '@/lib/apiKeys/sameOrigin';
import { readBoundedText } from '@/lib/proxy/boundedBody';
import { countedCaller } from '@/lib/proxy/caller';
import { failedOperation } from '@/lib/proxy/failedOperation';
import { problem, v2ProblemOf } from '@/lib/proxy/problem';
import { hitDaily } from '@/lib/proxy/rateLimit';

import { GUEST_COOKIE, GUEST_MAX_AGE, guestSubject, issueGuestCookie } from './guest';
import { visitorTokensConfigured } from './sign';

const unavailable = () =>
    v2ProblemOf(
        problem({
            status: 503,
            code: 'service_unavailable',
            detail: 'Guest registration is temporarily unavailable.',
            retryable: true,
        }),
    );

const invalid = (detail: string) =>
    v2ProblemOf(problem({ status: 400, code: 'request_invalid', detail, retryable: false }));

async function checkTurnstile(token: string, secret: string): Promise<boolean> {
    const answer = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ response: token, secret }),
        cache: 'no-store',
        signal: AbortSignal.timeout(5_000),
    });

    if (!answer.ok) throw new Error('Turnstile verification is unavailable.');

    const body: unknown = await answer.json();

    return typeof body === 'object' && body !== null && 'success' in body && body.success === true;
}

export const guestDeps = { checkTurnstile, hitDaily };

export async function registerGuest(request: NextRequest): Promise<Response> {
    if (!visitorTokensConfigured()) {
        return v2ProblemOf(
            problem({
                status: 404,
                code: 'not_found',
                detail: 'Guest registration is unavailable.',
                retryable: false,
            }),
        );
    }

    const refusal = refuseCrossOrigin(request);

    if (refusal) {
        return v2ProblemOf(refusal);
    }

    const noStore = { 'Cache-Control': 'no-store' };

    if (guestSubject(request.headers)) {
        return new Response(null, { status: 204, headers: noStore });
    }

    let payload: unknown;

    try {
        const text = await readBoundedText(request.body, 4096);
        payload = text === null ? null : JSON.parse(text);
    } catch {
        return invalid('A Turnstile response is required.');
    }
    const token =
        typeof payload === 'object' && payload !== null && 'token' in payload
            ? payload.token
            : null;

    if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
        return invalid('A Turnstile response is required.');
    }

    const secret = process.env.TURNSTILE_SECRET_KEY;
    const key = process.env.CALLER_HMAC_KEY;
    const address = countedCaller(request.headers);
    const limit = Number(process.env.GUEST_ISSUE_DAILY_MAX ?? 5);

    if (!secret || !key || !address || !Number.isSafeInteger(limit) || limit < 1) {
        return unavailable();
    }

    try {
        if (!(await guestDeps.checkTurnstile(token, secret))) {
            return invalid('Turnstile could not verify this response.');
        }

        const verdict = await guestDeps.hitDaily(`guest-issue:${address}`, limit);

        if (!verdict.allowed) {
            return v2ProblemOf(
                problem({
                    status: 429,
                    code: 'allowance_exhausted',
                    detail: 'This address has used its daily guest registrations.',
                    retryable: true,
                    headers: { 'Retry-After': String(verdict.reset) },
                }),
            );
        }
    } catch (error) {
        failedOperation('guest_registration', error);

        return unavailable();
    }

    const response = new NextResponse(null, { status: 204, headers: noStore });
    response.cookies.set(GUEST_COOKIE, issueGuestCookie(key), {
        httpOnly: true,
        sameSite: 'lax',
        secure: request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: GUEST_MAX_AGE,
    });

    return response;
}
