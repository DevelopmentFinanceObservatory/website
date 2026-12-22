import 'server-only';

import { createShare, readShare, type SharesBackend, SharesError } from '@/lib/chat/apisShares';
import { readStudioShareRequest, shareCreateProps } from '@/lib/chat/shareMode';
import { storeStudioShare } from '@/lib/chat/storeStudioShare';
import { buildStudioShare, readShareJson, studioShareRefusal } from '@/lib/chat/studioShare';
import { readComponent } from '@/lib/components/client';
import { COMPONENT_ID } from '@/lib/components/paths';
import {
    componentShareWritesEnabled,
    createComponentShare,
    nativeCards,
} from '@/lib/components/sharePages';
import { mintLibraryToken } from '@/lib/tokens/sign';
import { anonymousWho } from '@/lib/events/internalEng';
import { track } from '@/lib/events/track';
import { problem, requestInvalidProblem, unreachableProblem } from '@/lib/proxy/problem';
import { cardCreditsOf } from '@/lib/share/cardFacts';
import { shareCacheTag } from '@/lib/share/cardLoad';
import { cardDataDates } from '@/lib/studio/dataThrough';
import { cardDescription, panelViewOf } from '@/lib/studio/infoPanel';
import { createdDataCardIds, shownPageCards } from '@/lib/studio/slotCards';

import { gate, NO_STORE, notFound, type UserLookup } from './access';
import { artifactPath } from './artifact';
import { evergreenCheck, type PeriodLookup } from './evergreen';
import { changedText } from './evergreenRule';
import { allPeriodsFixed, type CardRefs } from './periods';
import {
    type ArtifactText,
    createIfCardsMatch,
    keyedCites,
    publishedCards,
    publishedCite,
    publishedFacts,
    publishedKind,
    readEdit,
    readPublish,
    readReplacement,
    topicLabel,
} from './publish';
import type * as store from './store';
import {
    type ShareSettling,
    settleShare,
    takeDownShare,
    type TokenShare,
    withdraw,
} from './withdraw';

/*
 * The handlers behind /api/library, which the Studio's share dialog and the
 * artifact page's edit dialog call with fetch. Each runs the gate in
 * ./access.ts first, and each mutation logs one line naming the actor and
 * the artifact.
 *
 * Every handler takes its dependencies as `deps` (`LibraryAdminDeps`), so a
 * test can stand in for the session, dfo-apis and the caches. The route
 * handlers pass the real ones (./server.ts, `libraryAdminDeps`).
 */

/** The store's reads and writes the handlers use (./store.ts). */
export type LibraryStore = Pick<
    typeof store,
    | 'addTopic'
    | 'artifactShare'
    | 'artifactText'
    | 'insertArtifact'
    | 'isArtifactPublished'
    | 'isArtifactWithdrawn'
    | 'isShareHeld'
    | 'listTopics'
    | 'publishTarget'
    | 'setReplacement'
    | 'updateArtifact'
    | 'withdrawArtifact'
>;

export type LibraryAdminDeps = {
    /** The signed-in user (`getUser`). */
    user: UserLookup;
    store: LibraryStore;
    /** dfo-apis' share routes, naming the caller of the request whose
     *  headers are given (`sharesBackendFor`). */
    shares: (headers: Headers) => SharesBackend;
    /** Records a share no take-down removed in `share_cleanup`
     *  (`keepShareForCleanup`). */
    keepForCleanup: ShareSettling['keepForCleanup'];
    /** Expires the cache entries under a tag at once (`revalidateTag` with
     *  `expire: 0`). */
    expireTag: (tag: string) => void;
    /** Purges a page's rendered output (`revalidatePath`). */
    expirePath: (path: string) => void;
    /** Runs a task after the response is sent (`after` from next/server). */
    after: (task: () => unknown) => void;
};

const unknownTopic = (): Response =>
    requestInvalidProblem('A topic is not one of the Library’s.', '/topics', NO_STORE);

const slugTaken = (): Response =>
    problem({
        status: 409,
        code: 'slug_taken',
        detail: 'Another artifact uses this URL. Choose a different one.',
        retryable: false,
        headers: NO_STORE,
        extra: { pointer: '/slug' },
    });

// A refusal from the steps the publish shares with `POST /api/share`, sent
// with NO_STORE as every answer here is. `at` names the member of the
// publish body the refused request sits in, which its pointer then starts
// with. A refusal with no pointer points at `at` itself.
const publishRefusal = async (refusal: Response, at?: string): Promise<Response> => {
    const body: unknown = await refusal.json();
    const headers = new Headers(refusal.headers);

    headers.set('Cache-Control', NO_STORE['Cache-Control']);

    const document =
        at && typeof body === 'object' && body !== null
            ? {
                  ...body,
                  pointer:
                      'pointer' in body && typeof body.pointer === 'string'
                          ? at + body.pointer
                          : at,
              }
            : body;

    return new Response(JSON.stringify(document), { status: refusal.status, headers });
};

const log = (action: string, actor: string, artifact: string) =>
    console.log(JSON.stringify({ severity: 'INFO', message: 'library', action, actor, artifact }));

const refresh = (deps: LibraryAdminDeps, slug: string) => {
    deps.expirePath('/library');
    deps.expirePath(artifactPath(slug));
};

/** GET /api/library/topics → { topics } */
export const topics = async (request: Request, deps: LibraryAdminDeps): Promise<Response> => {
    const { refusal } = await gate(request, false, deps.user);

    return (
        refusal ?? Response.json({ topics: await deps.store.listTopics() }, { headers: NO_STORE })
    );
};

/** POST /api/library/topics { label } → { topics }, the list with the new one. */
export const createTopic = async (request: Request, deps: LibraryAdminDeps): Promise<Response> => {
    const { refusal, admin } = await gate(request, true, deps.user);

    if (refusal) {
        return refusal;
    }

    const body: unknown = await request.json().catch(() => null);
    const label = topicLabel(
        typeof body === 'object' && body !== null && 'label' in body ? body.label : null,
    );

    if (!label) {
        return requestInvalidProblem(
            'Give the topic a name of 1 to 40 characters.',
            '/label',
            NO_STORE,
        );
    }

    if (!(await deps.store.addTopic(label))) {
        return problem({
            status: 400,
            code: 'topic_taken',
            detail: 'The Library has a topic with that name.',
            retryable: false,
            extra: { pointer: '/label' },
            headers: NO_STORE,
        });
    }

    log('topic.add', admin.email, label);

    return Response.json({ topics: await deps.store.listTopics() }, { headers: NO_STORE });
};

// The share's page would show data cards other than the ones the publish
// cites (`sameCardIds`), so the stored citations would credit the wrong cards
// or none.
const cardsMismatch = (): Response =>
    problem({
        status: 409,
        code: 'cards_mismatch',
        detail: 'The cards to publish do not match the cards the page would show.',
        retryable: false,
        headers: NO_STORE,
    });

const artifactWithdrawn = (): Response =>
    problem({
        status: 409,
        code: 'artifact_withdrawn',
        detail: 'This was published and then withdrawn.',
        retryable: false,
        headers: NO_STORE,
    });

// Takes down a share no artifact on show holds, in dfo-apis, or else
// records it in `share_cleanup` for an operator, with the alerted
// `share_cleanup_recorded` line (./withdraw.ts, `settleShare`).
// The share's cached rows (./chartData.ts) are expired at once, so a page
// or CSV served after the take-down reads dfo-apis again.
const settling = (deps: LibraryAdminDeps, headers: Headers): ShareSettling => ({
    takeDown: async (share) => {
        const outcome = await takeDownShare(() => deps.shares(headers), share, mintLibraryToken);

        // A cache that fails to expire must not stop `settleShare` recording
        // the outcome, so the failure is logged and the outcome returned.
        try {
            deps.expireTag(shareCacheTag(share.shareId));
        } catch (error) {
            console.warn('share_cache_expiry_failed', {
                share: share.shareId,
                error: String(error),
            });
        }

        return outcome;
    },
    keepForCleanup: deps.keepForCleanup,
});

// `settling` for a publish that stored no row. Two tries of one publish make
// one component page, so a page an artifact on show holds is left up.
const settlingUnheld = (deps: LibraryAdminDeps, headers: Headers): ShareSettling => {
    const settle = settling(deps, headers);

    return {
        ...settle,
        takeDown: async (share) => {
            if (!COMPONENT_ID.test(share.shareId)) {
                return settle.takeDown(share);
            }

            try {
                return (await deps.store.isShareHeld(share.shareId))
                    ? 'done'
                    : await settle.takeDown(share);
            } catch (error) {
                return String(error);
            }
        },
    };
};

/** What the steps of a publish after its share is made end with: the row
 *  they stored, or the answer to send when they stored none. */
type Stored<Row> = { row: Row } | { answer: Response };

// Runs the steps of a publish that follow the making of its `share`, and
// takes the share down (`settleShare`) on every exit that stores no row: an
// `answer` they return, or an error they throw. The row-less share has no
// token anywhere else, so a share neither taken down nor recorded is known
// only by its `share_cleanup_not_recorded` line, and the publish's own
// answer stands. A cleanup that
// throws on the error path is logged (`share_cleanup_failed`) and the steps'
// error is the one rethrown.
const withShareCleanup = async <Row>(
    settle: ShareSettling,
    share: TokenShare,
    adminId: string,
    steps: () => Promise<Stored<Row>>,
): Promise<Stored<Row>> => {
    let stored: Stored<Row>;

    try {
        stored = await steps();
    } catch (error) {
        try {
            await settleShare(settle, share, adminId);
        } catch (cleanupError) {
            console.error('share_cleanup_failed', {
                share: share.shareId,
                error: String(cleanupError),
            });
        }

        throw error;
    }

    if ('answer' in stored) {
        await settleShare(settle, share, adminId);
    }

    return stored;
};

// The lookup of a live artifact's period modes through the site's own
// dfo-apis client, which reads the component of each card `refs` names.
const periodLookup =
    (shares: SharesBackend, refs: (signal: AbortSignal) => Promise<CardRefs>): PeriodLookup =>
    async (signal) =>
        allPeriodsFixed({ apisBase: shares.base, fetch: shares.fetch, signal }, await refs(signal));

const WITHDRAWAL_RETRY = {
    unsettled:
        'Its chart could not be taken down or queued for removal, so it is still published. Try again.',
    unwritten: 'Its chart is taken down, but the withdrawal was not saved. Try again.',
};

/**
 * POST /api/library/artifacts (PublishInput, src/lib/library/publish.ts)
 * → 201 { slug, title } for a new artifact, 200 { slug, title } for the one
 * an earlier try with the same `publishKey` made, with the title it stored,
 * and 409 `artifact_withdrawn` when that artifact has since been withdrawn.
 * A body with a `slug` publishes under that slug, and answers 409
 * `slug_taken` at `/slug` when any artifact holds it, withdrawn ones
 * included. Without one, the slug is made from the title, with a number
 * after it when that is taken.
 *
 * Before the share is made, a live artifact's text is held to the evergreen
 * rule (./evergreen.ts), with the year rules spared when every data card's
 * periods are fixed (./periods.ts). A snapshot's text is not checked. A 400
 * `not_evergreen` names each sentence that states what the data shows now, a
 * 503 `evergreen_check_unavailable` says the check could not run, and a 502
 * `evergreen_check_refused` says TypeSafe refused the request. A 201 or 200
 * after the check carries `warnings`, the sentences that passed with a doubt
 * (`EvergreenNotice`).
 *
 * The share is made here, exactly as `POST /api/share` makes one
 * (src/lib/chat/studioShare.ts) and with its refusals, under a write token
 * the Library keeps in the artifact's row. The artifact's kind, mode,
 * sources and steps come from the cards that share shows. A text card is
 * refused, since the Library has no kind for it. A publish whose cards are
 * not the data cards the share's page shows, one for one (`sameCardIds`),
 * answers 409 `cards_mismatch` before any share is made, since its citations
 * name the cards by id. When the row is not stored, because a try with the
 * same key stored first, a topic has gone, another publish took the chosen
 * slug or the insert failed, the new share is taken down.
 */
export const publish = async (request: Request, deps: LibraryAdminDeps): Promise<Response> => {
    const { refusal, admin } = await gate(request, true, deps.user);

    if (refusal) {
        return refusal;
    }

    const body = await readShareJson(request.body);

    if (body instanceof Response) {
        return publishRefusal(body);
    }

    const read = readPublish(body);

    if (!read.ok) {
        return requestInvalidProblem(read.detail, read.pointer || undefined, NO_STORE);
    }

    const { text, publishKey, slug } = read.value;
    // One read answers both, so an earlier try that commits meanwhile is
    // seen as that try, and its slug never reads as another artifact's.
    const { earlier, slugHeld } = await deps.store.publishTarget(publishKey, slug);

    if (earlier?.withdrawn) {
        return artifactWithdrawn();
    }

    if (earlier) {
        return Response.json({ slug: earlier.slug, title: earlier.title }, { headers: NO_STORE });
    }

    if (slugHeld) {
        return slugTaken();
    }

    const known = new Set(await deps.store.listTopics());

    if (!text.topics.every((topic) => known.has(topic))) {
        return unknownTopic();
    }

    const shareRequest = readStudioShareRequest(read.value.share);

    if (shareRequest instanceof Response) {
        return publishRefusal(shareRequest, '/share');
    }

    const shown = publishedCards(shareRequest);
    const kind = publishedKind(read.value.share.kind, shown);

    if (!kind) {
        return requestInvalidProblem(
            'Publish a chart, a table or a key number. A text card cannot be published.',
            '/share/cardId',
            NO_STORE,
        );
    }

    const mode = shareRequest.mode;
    const checked = await evergreenCheck(
        text,
        { publishKey },
        {
            mode,
            periods: periodLookup(deps.shares(request.headers), async () =>
                shown.flatMap((card) => (card.kind === 'text' ? [] : [card.ref ?? null])),
            ),
        },
    );

    if ('refusal' in checked) {
        return checked.refusal;
    }

    const { warnings } = checked;

    const share = await buildStudioShare(
        { shares: deps.shares(request.headers) },
        shareRequest,
        // An artifact's page reads its cards from the share's slots.
        { stored: false },
    );

    if (share instanceof Response) {
        return publishRefusal(share);
    }

    const today = new Date().toISOString().slice(0, 10);
    const cards = shown.flatMap((card) =>
        card.kind === 'text'
            ? []
            : [
                  {
                      card,
                      view: card.info ? panelViewOf(card.info, { retrievedOn: today }) : null,
                      cite: (card.info && cardDescription(card.info)?.cite) || null,
                  },
              ],
    );
    const shownIds = createdDataCardIds(share);
    const cardIds = cards.map(({ card }) => card.id);

    let created: { id: string; writeToken: string } | null;

    try {
        created = await createIfCardsMatch(shownIds, cardIds, async () => {
            const backend = deps.shares(request.headers);

            if (componentShareWritesEnabled() && nativeCards(share.cards)) {
                const page = await createComponentShare(
                    backend,
                    share,
                    mintLibraryToken(admin.id),
                    { action: publishKey, listed: true },
                );

                // A component is managed with a fresh token for its original Library publisher.
                return { id: page.id, writeToken: `component-owner:${admin.id}` };
            }

            return storeStudioShare(
                backend,
                share,
                () => mintLibraryToken(admin.id),
                (checked) => createShare(backend, checked),
            );
        });
    } catch (error) {
        if (error instanceof SharesError) {
            return publishRefusal(studioShareRefusal(shareRequest, error));
        }

        throw error;
    }

    if (!created) {
        console.error(
            JSON.stringify({
                severity: 'WARNING',
                message: 'library',
                action: 'publish.cards_mismatch',
                actor: admin.email,
                shown: shownIds,
                published: cardIds,
            }),
        );

        return cardsMismatch();
    }

    const views = cards.flatMap(({ view }) => (view ? [view] : []));
    const shareId = created.id;
    const writeToken = created.writeToken;

    const stored = await withShareCleanup(
        settlingUnheld(deps, request.headers),
        { shareId, writeToken },
        admin.id,
        async (): Promise<Stored<{ slug: string; title: string }>> => {
            const made = await deps.store.insertArtifact(
                {
                    ...text,
                    publishKey,
                    ...(slug ? { slug } : {}),
                    shareId,
                    shareWriteToken: writeToken,
                    kind,
                    mode,
                    ...publishedFacts(kind, views),
                    cardDates: cards.map(({ card }) => cardDataDates(card.info)),
                    cardCites: keyedCites(
                        shownIds,
                        cards.map((shownCard) => ({ ...shownCard, id: shownCard.card.id })),
                        ({ card, view, cite }) =>
                            publishedCite(
                                card.kind === 'key_number' ? card.label : card.title,
                                view,
                                cite,
                                card.info ? cardCreditsOf(card.info) : null,
                            ),
                    ),
                },
                admin.id,
            );

            if (made === 'unknown_topic') {
                return { answer: unknownTopic() };
            }

            if (made === 'slug_taken') {
                return { answer: slugTaken() };
            }

            if (!made.created) {
                return {
                    answer: made.withdrawn
                        ? artifactWithdrawn()
                        : Response.json(
                              { slug: made.slug, title: made.title, warnings },
                              { headers: NO_STORE },
                          ),
                };
            }

            return { row: made };
        },
    );

    if ('answer' in stored) {
        return stored.answer;
    }

    const made = stored.row;

    // Recorded after the response, as `POST /api/share` records its own, so
    // the views of the artifact's share join to its creation. The share
    // belongs to the Library, so the event names no account
    // (docs/analytics.md, `share.create`).
    deps.after(() =>
        track('share.create', shareCreateProps({ id: shareId, kind: share.kind, mode }), {
            ...anonymousWho({ ...admin, emailVerified: true }),
            headers: request.headers,
        }),
    );

    log('publish', admin.email, made.slug);
    refresh(deps, made.slug);

    return Response.json(
        { slug: made.slug, title: made.title, warnings },
        { status: 201, headers: NO_STORE },
    );
};

// The stored text and topics with the revision they are at, which the 409
// and the GET answer. The artifact's mode and share stay on the server.
const storedText = ({
    title,
    description,
    contentTitle,
    content,
    topics,
    revision,
}: ArtifactText & { revision: number }) => ({
    title,
    description,
    contentTitle,
    content,
    topics,
    revision,
});

// `latest` lets the editor compare its draft and save it from that revision.
const artifactChanged = (latest: ArtifactText & { revision: number }): Response =>
    problem({
        status: 409,
        code: 'artifact_changed',
        detail: 'Someone changed this artifact after you opened it.',
        retryable: false,
        extra: { latest: storedText(latest) },
        headers: NO_STORE,
    });

/**
 * GET /api/library/artifacts/<id> → { title, description, contentTitle,
 * content, topics, revision }, the stored text an edit starts from, for an
 * edit whose 409 carried none it could read.
 */
export const stored = async (
    request: Request,
    id: string,
    deps: LibraryAdminDeps,
): Promise<Response> => {
    const { refusal } = await gate(request, false, deps.user);

    if (refusal) {
        return refusal;
    }

    const latest = await deps.store.artifactText(id);

    return latest ? Response.json(storedText(latest), { headers: NO_STORE }) : notFound();
};

/**
 * PATCH /api/library/artifacts/<id> (ArtifactEdit: the text and the
 * `revision` it was loaded at) → { slug, revision, warnings }. An edit from a revision
 * the artifact has moved on from answers 409 `artifact_changed` with the
 * `latest` stored text, topics and revision, before the check and again at
 * the write, which applies only while the row is at that
 * revision. So the text the evergreen rule passed is the text that
 * goes live, however long the check takes. The text fields the edit changes
 * are held to the evergreen rule first, outside any transaction, with the
 * publish's 400, 502 and 503 answers, as the publish holds them. A
 * snapshot's text is not checked, and a live artifact's cards are read from
 * its share for their period modes. `warnings` lists the sentences that
 * passed with a doubt (./evergreen.ts, `EvergreenNotice`).
 */
export const edit = async (
    request: Request,
    id: string,
    deps: LibraryAdminDeps,
): Promise<Response> => {
    const { refusal, admin } = await gate(request, true, deps.user);

    if (refusal) {
        return refusal;
    }

    const read = readEdit(await request.json().catch(() => null));

    if (!read.ok) {
        return requestInvalidProblem(read.detail, read.pointer || undefined, NO_STORE);
    }

    const { text, revision } = read.value;
    const stored = await deps.store.artifactText(id);

    if (!stored) {
        return notFound();
    }

    if (stored.revision !== revision) {
        return artifactChanged(stored);
    }

    const checked = await evergreenCheck(
        changedText(stored, text),
        { artifact: id },
        {
            mode: stored.mode,
            periods: periodLookup(deps.shares(request.headers), async (signal) => {
                const backend = { ...deps.shares(request.headers), signal };

                if (COMPONENT_ID.test(stored.shareId)) {
                    const page = await readComponent(backend, stored.shareId, { expand: true });

                    return (
                        page?.component.items.map((item) =>
                            typeof item === 'string'
                                ? null
                                : { component_id: item.id, revision: item.revision },
                        ) ?? []
                    );
                }

                const share = await readShare(
                    { ...deps.shares(request.headers), signal },
                    stored.shareId,
                );

                if (!share) {
                    throw new SharesError('not_found', { status: 404 });
                }

                // The cards the artifact shows: a card share's later
                // slots draw nowhere.
                return shownPageCards(share).map(({ ref }) => ref);
            }),
        },
    );

    if ('refusal' in checked) {
        return checked.refusal;
    }

    const changed = await deps.store.updateArtifact(id, text, revision);

    if (changed === 'not_found') {
        return notFound();
    }

    if (changed === 'artifact_changed') {
        const latest = await deps.store.artifactText(id);

        return latest ? artifactChanged(latest) : notFound();
    }

    if (changed === 'unknown_topic') {
        return unknownTopic();
    }

    log('edit', admin.email, changed.slug);
    refresh(deps, changed.slug);

    return Response.json({ ...changed, warnings: checked.warnings }, { headers: NO_STORE });
};

const replacementUnavailable = (): Response =>
    problem({
        status: 400,
        code: 'replacement_unavailable',
        detail: 'The replacement must be another artifact on show in the Library.',
        retryable: false,
        extra: { pointer: '/replacedBy' },
        headers: NO_STORE,
    });

// The replacement a withdrawal or a later change names, or the refusal to
// send: a body that cannot be read or is not one (with `required`, one
// without `replacedBy`), an artifact naming itself, or a replacement not on
// show. Only a body with no bytes at all names no replacement, so a body
// lost in transit withdraws nothing.
const namedReplacement = async (
    request: Request,
    id: string,
    isPublished: LibraryStore['isArtifactPublished'],
    required = false,
): Promise<{ replacedBy: string | null } | { refusal: Response }> => {
    let text: string;

    try {
        text = await request.text();
    } catch {
        return {
            refusal: requestInvalidProblem(
                'The request body could not be read.',
                undefined,
                NO_STORE,
            ),
        };
    }

    let body: unknown;

    if (text !== '') {
        try {
            body = JSON.parse(text);
        } catch {
            return { refusal: requestInvalidProblem('Send a JSON object.', undefined, NO_STORE) };
        }
    }

    const read = readReplacement(body, { required });

    if (!read.ok) {
        return {
            refusal: requestInvalidProblem(read.detail, read.pointer || undefined, NO_STORE),
        };
    }

    if (read.value !== null && (read.value === id || !(await isPublished(read.value)))) {
        return { refusal: replacementUnavailable() };
    }

    return { replacedBy: read.value };
};

/**
 * DELETE /api/library/artifacts/<id> → 204, or 502 `transient_unavailable`
 *
 * The body is optional: an empty one names no replacement, and
 * `{ replacedBy }` names the artifact on show whose page the withdrawn
 * address then links to. A body that cannot be read or parsed answers 400
 * and withdraws nothing, and a replacement that is the
 * artifact itself or not on show answers 400 `replacement_unavailable` at
 * `/replacedBy` before anything changes. The withdrawal checks the
 * replacement again as it commits (`withdrawArtifact`). When the
 * replacement has been withdrawn meanwhile, the share is settled by then,
 * so the artifact is withdrawn without it, and the answer is 409
 * `withdrawn_without_replacement` with its `slug`, whose page lets an admin
 * name another.
 *
 * Takes the artifact's share down in dfo-apis, or, when dfo-apis cannot,
 * records it in `share_cleanup` for an operator. Once one of those holds, it
 * withdraws the artifact, erases its title and text and forgets the share's
 * token, and answers 204, as does a DELETE that meets the row withdrawn by
 * another one meanwhile. Its address stays and shows that it was withdrawn,
 * and a later DELETE answers 404. When neither holds, nothing changes: the
 * artifact stays published and the answer is a retryable 502, so the Edit
 * dialog's Delete tries again. When the share is settled and the row write
 * fails, the answer is the same retryable 502, and the retry withdraws the
 * row (./withdraw.ts).
 */
export const remove = async (
    request: Request,
    id: string,
    deps: LibraryAdminDeps,
): Promise<Response> => {
    const { refusal, admin } = await gate(request, true, deps.user);

    if (refusal) {
        return refusal;
    }

    const named = await namedReplacement(request, id, deps.store.isArtifactPublished);

    if ('refusal' in named) {
        return named.refusal;
    }

    let replacementRefused = false;
    const withdrawn = await withdraw(
        {
            ...settling(deps, request.headers),
            share: deps.store.artifactShare,
            withdraw: async (artifactId) => {
                const done = await deps.store.withdrawArtifact(artifactId, named.replacedBy);

                replacementRefused = done !== 'not_found' && done.replacement === 'refused';

                return done;
            },
            isWithdrawn: deps.store.isArtifactWithdrawn,
        },
        id,
        admin.id,
    );

    if (withdrawn === 'not_found') {
        return notFound();
    }

    if (withdrawn.outcome !== 'withdrawn') {
        log(`delete.${withdrawn.outcome}`, admin.email, withdrawn.slug);

        return unreachableProblem(WITHDRAWAL_RETRY[withdrawn.outcome], NO_STORE);
    }

    log('delete', admin.email, withdrawn.slug);
    refresh(deps, withdrawn.slug);

    if (replacementRefused) {
        return problem({
            status: 409,
            code: 'withdrawn_without_replacement',
            detail: 'It was withdrawn, but its replacement was withdrawn meanwhile, so its page links nowhere. Name another replacement on its page.',
            retryable: false,
            extra: { slug: withdrawn.slug },
            headers: NO_STORE,
        });
    }

    return new Response(null, { status: 204, headers: NO_STORE });
};

/**
 * PUT /api/library/artifacts/<id>/replacement { replacedBy } → { slug }
 *
 * Points a withdrawn artifact's address at another artifact on show, or at
 * nothing with null. A body without `replacedBy` answers 400 at
 * `/replacedBy`. Answers 404 for an id no withdrawn artifact has, and
 * the withdrawal's 400 `replacement_unavailable` for a replacement that is
 * the artifact itself or not on show, checked again under a lock as the
 * write commits.
 */
export const replace = async (
    request: Request,
    id: string,
    deps: LibraryAdminDeps,
): Promise<Response> => {
    const { refusal, admin } = await gate(request, true, deps.user);

    if (refusal) {
        return refusal;
    }

    const named = await namedReplacement(request, id, deps.store.isArtifactPublished, true);

    if ('refusal' in named) {
        return named.refusal;
    }

    const changed = await deps.store.setReplacement(id, named.replacedBy);

    if (changed === 'not_found') {
        return notFound();
    }

    if (changed === 'replacement_unavailable') {
        return replacementUnavailable();
    }

    log('replace', admin.email, changed.slug);
    refresh(deps, changed.slug);

    return Response.json(changed, { headers: NO_STORE });
};
