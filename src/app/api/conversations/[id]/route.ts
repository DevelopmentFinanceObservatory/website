import { NextResponse } from 'next/server';

import { getUser } from '@/lib/auth/session';
import {
    deleteConversation,
    getConversation,
    upsertConversation,
} from '@/lib/chat/conversationStore';
import { isSaveableConversation, MAX_SAVE_WRITER_CHARS } from '@/lib/chat/conversationSave';
import type { ConversationSave } from '@/lib/chat/saveChanges';
import {
    missingProblem,
    problem,
    requestInvalidProblem,
    unauthorizedProblem,
} from '@/lib/proxy/problem';
import { isConversationId, MAX_CONVERSATION_ID_CHARS } from '@/lib/studio/studioAccess';

type Params = { params: Promise<{ id: string }> };

// GET    /api/conversations/:id → the full saved document
// PUT    /api/conversations/:id → save (insert, or write what the page changed)
// DELETE /api/conversations/:id
export const GET = async (_request: Request, { params }: Params) => {
    const user = await getUser();

    if (!user) {
        return unauthorizedProblem();
    }

    const { id } = await params;

    if (!isConversationId(id)) {
        return missingProblem('There is no such conversation.');
    }

    const saved = await getConversation(user.id, id);

    if (!saved) {
        return missingProblem('There is no such conversation.');
    }

    return NextResponse.json({ conversation: saved });
};

export const PUT = async (request: Request, { params }: Params) => {
    const user = await getUser();

    if (!user) {
        return unauthorizedProblem();
    }

    const { id } = await params;
    const body = (await request.json().catch(() => null)) as ConversationSave | null;

    if (!isSaveableConversation(id, body)) {
        return requestInvalidProblem(
            `The body needs the conversation id from the path, a title, and a list of messages. Ids must be non-empty, at most ${MAX_CONVERSATION_ID_CHARS} characters, and free of control characters. saveWriter and saveSeq come together or not at all: saveWriter is 1 to ${MAX_SAVE_WRITER_CHARS} characters with no control characters, and saveSeq is a non-negative safe integer. sessionTitle holds typed and written, both text, and typedAt, a number, each optional. changed lists the parts of the document to write, each a list of a field, and for a field of entries the entry.`,
        );
    }

    if (!(await upsertConversation(user.id, body))) {
        return problem({
            status: 410,
            code: 'conversation_deleted',
            detail: 'This conversation was deleted.',
            retryable: false,
        });
    }

    return NextResponse.json({ ok: true });
};

export const DELETE = async (_request: Request, { params }: Params) => {
    const user = await getUser();

    if (!user) {
        return unauthorizedProblem();
    }

    const { id } = await params;

    if (!isConversationId(id)) {
        return missingProblem('There is no such conversation.');
    }

    await deleteConversation(user.id, id);

    return NextResponse.json({ ok: true });
};
