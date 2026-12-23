/** `limited` is the day's guest registrations of the visitor's address used up. */
export type GuestRegistration = 'registered' | 'limited' | 'failed';

export async function registerStudioGuest(token: string): Promise<GuestRegistration> {
    try {
        const response = await fetch('/api/guest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
            credentials: 'same-origin',
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });

        if (response.status === 429) return 'limited';

        return response.status === 204 ? 'registered' : 'failed';
    } catch {
        return 'failed';
    }
}
