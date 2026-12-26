/**
 * Reads a request body as text, up to `maxBytes`. A chunked request declares
 * no length, so the count runs over the bytes as they arrive: past the cap
 * the stream is cancelled and the rest is never read. Resolves to null when
 * the body is over the cap, and to '' when there is no body.
 */
export const readBoundedText = async (
    body: ReadableStream<Uint8Array> | null,
    maxBytes: number,
    { fatal = false, signal }: { fatal?: boolean; signal?: AbortSignal } = {},
): Promise<string | null> => {
    if (!body) {
        return '';
    }

    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal });
    let size = 0;
    let text = '';
    const abort = () => {
        void reader.cancel(signal?.reason).catch(() => {});
    };
    signal?.addEventListener('abort', abort, { once: true });

    try {
        signal?.throwIfAborted();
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
    } catch (error) {
        void reader.cancel(error).catch(() => {});

        throw error;
    } finally {
        signal?.removeEventListener('abort', abort);
        reader.releaseLock();
    }
};
