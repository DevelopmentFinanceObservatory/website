// OpenAI needs the exact token as plain text, with no trailing newline. Dynamic, or Next would
// prerender this GET with the build's value.
export const dynamic = 'force-dynamic';

export const GET = (): Response => {
    const token = process.env.OPENAI_APPS_CHALLENGE?.trim();

    if (!token) {
        return new Response(null, { status: 404 });
    }

    return new Response(token, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
