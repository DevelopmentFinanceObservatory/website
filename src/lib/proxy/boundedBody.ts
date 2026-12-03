/**
 * Reads a request body as text, up to `maxBytes`. A chunked request declares
 * no length, so the count runs over the bytes as they arrive: past the cap
 * the stream is cancelled and the rest is never read. Resolves to null when
 * the body is over the cap, and to '' when there is no body. When `signal`
 * aborts first, the stream is cancelled and the read rejects with the
 * signal's reason.
 */
export const readBoundedText = async (
    body: ReadableStream<Uint8Array> | null,
    maxBytes: number,
    signal?: AbortSignal,
): Promise<string | null> => {
    if (!body) {
        return '';
    }

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';

    // Cancelling the reader settles a read that is waiting for bytes, which
    // then reports the end of the stream.
    const abort = (): void => void reader.cancel().catch(() => {});

    if (signal?.aborted) {
        abort();
        signal.throwIfAborted();
    }

    signal?.addEventListener('abort', abort, { once: true });

    try {
        for (;;) {
            const { done, value } = await reader.read();

            signal?.throwIfAborted();

            if (done) {
                return text + decoder.decode();
            }

            size += value.byteLength;

            if (size > maxBytes) {
                await reader.cancel();

                return null;
            }

            text += decoder.decode(value, { stream: true });
        }
    } finally {
        signal?.removeEventListener('abort', abort);
    }
};
