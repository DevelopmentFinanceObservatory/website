import type { PlaceOptionsRead } from './studioClient';

export type PlaceListAt = {
    conversation: string;
    componentId: string;
    revision: number;
    role: string;
};

type Read = { read: Promise<PlaceOptionsRead>; callers: number; stop: AbortController };

type CardReads = { conversation: string; revision: number; roles: Map<string, Read> };

export type PlaceLists = {
    /** `signal` takes one caller off: its promise rejects, and the read stops once every caller has
     *  left. A caller with a signal also rejects when the store stops the read. A read that failed
     *  is forgotten, so the next call reads again. */
    read: (at: PlaceListAt, signal?: AbortSignal) => Promise<PlaceOptionsRead>;
    drop: (componentId: string) => void;
    clear: () => void;
};

/**
 * A read for another conversation or revision of a card first forgets its lists and stops their
 * reads.
 */
export const placeLists = (
    run: (at: PlaceListAt, signal: AbortSignal) => Promise<PlaceOptionsRead>,
): PlaceLists => {
    const cards = new Map<string, CardReads>();

    const stopAll = (card: CardReads) => {
        for (const held of card.roles.values()) held.stop.abort();
    };

    const drop = (componentId: string) => {
        const card = cards.get(componentId);

        if (!card) return;

        cards.delete(componentId);
        stopAll(card);
    };

    const readsFor = ({ conversation, componentId, revision }: PlaceListAt): CardReads => {
        const card = cards.get(componentId);

        if (card && card.conversation === conversation && card.revision === revision) {
            return card;
        }

        drop(componentId);

        const fresh: CardReads = { conversation, revision, roles: new Map() };

        cards.set(componentId, fresh);

        return fresh;
    };

    const read = (at: PlaceListAt, signal?: AbortSignal): Promise<PlaceOptionsRead> => {
        const { roles } = readsFor(at);
        let held = roles.get(at.role);

        if (!held) {
            const stop = new AbortController();
            const forget = () => {
                if (roles.get(at.role) === entry) roles.delete(at.role);
            };
            const entry: Read = {
                stop,
                callers: 0,
                read: run(at, stop.signal).then(
                    (answer) => {
                        if (answer.kind !== 'options') forget();

                        return answer;
                    },
                    (error: unknown) => {
                        forget();

                        throw error;
                    },
                ),
            };

            roles.set(at.role, entry);
            held = entry;
        }

        if (!signal) return held.read;

        const shared = held;

        shared.callers += 1;

        return new Promise((resolve, reject) => {
            let left = false;
            const settle = (): boolean => {
                if (left) return false;

                left = true;
                signal.removeEventListener('abort', leave);
                shared.stop.signal.removeEventListener('abort', stopped);
                shared.callers -= 1;

                return true;
            };
            const stopped = () => {
                if (settle()) reject(shared.stop.signal.reason);
            };
            const leave = () => {
                if (!settle()) return;

                if (shared.callers === 0) {
                    shared.stop.abort();

                    if (roles.get(at.role) === shared) roles.delete(at.role);
                }

                reject(signal.reason);
            };

            if (signal.aborted) {
                leave();

                return;
            }

            signal.addEventListener('abort', leave, { once: true });
            shared.stop.signal.addEventListener('abort', stopped, { once: true });
            shared.read.then(
                (answer) => {
                    if (settle()) resolve(answer);
                },
                (error: unknown) => {
                    if (settle()) reject(error);
                },
            );
        });
    };

    const clear = () => {
        for (const card of cards.values()) stopAll(card);

        cards.clear();
    };

    return { read, drop, clear };
};
