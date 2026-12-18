export async function registerStudioGuest(token: string): Promise<boolean> {
    try {
        const response = await fetch('/api/guest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
            credentials: 'same-origin',
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });

        return response.status === 204;
    } catch {
        return false;
    }
}
