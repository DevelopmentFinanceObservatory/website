'use client';

import ClearModal from './ClearModal';
import CustomizePanel from './CustomizePanel';
import EditTitleModal from './EditTitleModal';
import NoteModal from './NoteModal';
import ShareModal, { type ShareDatum } from './ShareModal';
import TextCardModal from './TextCardModal';
import type { StudioModalsState } from './useStudioModals';
import type { CanvasDocument } from '../hooks/useCanvasDocument';

import { useAdmin } from '@/hooks/useAdmin';
import type { SavedConversation } from '@/lib/chat/history';
import type { Widget } from '@/lib/chat/widgets';
import { isLiveDataCard } from '@/lib/studio/liveCards';
import type { ShareLinkDeps } from '@/lib/studio/shareDialog';
import { widgetTitle } from '@/lib/studio/widgetTitle';

type StudioModalsProps = {
    modals: StudioModalsState;
    doc: CanvasDocument;
    // The cards currently on the sheet (the title/note modals look theirs up).
    visibleWidgets: Widget[];
    // The conversation's display title and the first prompt (title reset).
    title: string;
    firstPrompt: string;
    shareData: ShareDatum[];
    createShare: ShareLinkDeps['createShare'];
    // The conversation as it is saved, which the share dialog reads for the
    // owner's own titles and notes, and as a Library publish sends it.
    shareSnapshot: () => SavedConversation | null;
    publicSnapshot: () => Promise<SavedConversation | null>;
    // Signed out: the share dialog makes unowned snapshots only.
    guest?: boolean;
    // Clears the canvas once the guest has said so.
    onClear: () => void;
    // Keeps the canvas for a guest who leaves to sign in. False when it could
    // not be kept.
    onSignIn: () => boolean;
    // A card's title as its face shows it (the Publish tab's list).
    cardTitleOf: (id: string) => string;
};

/**
 * Every Studio dialog, wired to the canvas document: Customize (theme),
 * Text Card (add/edit), Edit Title (a card's, the conversation's), Note,
 * Share, and the question before a guest's canvas is cleared. Each is keyed per OPENING (modals.seq) so its fields start from the
 * right prefill and the node survives its close animation.
 */
const StudioModals = ({
    modals,
    doc,
    visibleWidgets,
    title,
    firstPrompt,
    shareData,
    createShare,
    shareSnapshot,
    publicSnapshot,
    guest = false,
    onClear,
    onSignIn,
    cardTitleOf,
}: StudioModalsProps) => {
    const admin = useAdmin(!guest);
    const { seq } = modals;
    const editingText = modals.textCard.editingId
        ? doc.textCards.find((card) => card.id === modals.textCard.editingId)
        : undefined;
    const editingTitleWidget = modals.cardTitle.editingId
        ? visibleWidgets.find((widget) => widget.id === modals.cardTitle.editingId)
        : undefined;
    // A share is offered live when it would hold a card that draws data. For
    // the whole canvas that is any data card on it, and for one card that
    // card itself.
    const { scope } = modals.share;
    const sharesData =
        scope.kind === 'whole'
            ? visibleWidgets.some(isLiveDataCard)
            : visibleWidgets.some((widget) => widget.id === scope.id && isLiveDataCard(widget));

    return (
        <>
            <CustomizePanel
                open={modals.customize.open}
                onOpenChange={modals.customize.setOpen}
                theme={doc.theme}
                onChange={doc.setTheme}
            />
            <TextCardModal
                key={`text-${seq}`}
                open={modals.textCard.open}
                onOpenChange={modals.textCard.setOpen}
                initial={
                    editingText ? { title: editingText.title, body: editingText.body } : undefined
                }
                onSubmit={(cardTitle, body) =>
                    doc.upsertTextCard(modals.textCard.editingId, cardTitle, body)
                }
            />
            <EditTitleModal
                key={`card-title-${seq}`}
                open={modals.cardTitle.open && !!editingTitleWidget}
                onOpenChange={(open) => {
                    if (!open) {
                        modals.cardTitle.setOpen(false);
                    }
                }}
                current={
                    editingTitleWidget
                        ? (doc.titles[editingTitleWidget.id] ?? widgetTitle(editingTitleWidget))
                        : ''
                }
                original={editingTitleWidget ? widgetTitle(editingTitleWidget) : ''}
                onSubmit={(next) => {
                    if (!editingTitleWidget) {
                        return;
                    }

                    // The dialog trims what it submits.
                    if (next === widgetTitle(editingTitleWidget).trim()) {
                        doc.removeTitle(editingTitleWidget.id);
                    } else {
                        doc.setTitle(editingTitleWidget.id, next);
                    }
                }}
            />
            <EditTitleModal
                key={`conversation-title-${seq}`}
                open={modals.title.open}
                onOpenChange={(open) => {
                    if (!open) {
                        modals.title.setOpen(false);
                    }
                }}
                current={title}
                // Reset = back to the harness's title, or the first prompt.
                original={doc.conversationTitle.written ?? firstPrompt}
                onSubmit={(next, { opened, reset }) => {
                    if (reset || next !== opened) {
                        doc.setConversationTitle(reset ? null : next);
                    }
                }}
            />
            <NoteModal
                key={`note-${seq}`}
                open={modals.note.open && !!modals.note.editingId}
                onOpenChange={(open) => {
                    if (!open) {
                        modals.note.setOpen(false);
                    }
                }}
                initial={modals.note.editingId ? doc.notes[modals.note.editingId] : undefined}
                onSubmit={(note) => {
                    if (modals.note.editingId) {
                        doc.setNote(modals.note.editingId, note);
                    }
                }}
                onRemove={() => {
                    if (modals.note.editingId) {
                        doc.removeNote(modals.note.editingId);
                    }
                }}
            />
            <ClearModal
                key={`clear-${seq}`}
                open={modals.clear.open}
                onOpenChange={modals.clear.setOpen}
                onClear={onClear}
                onSignIn={onSignIn}
            />
            <ShareModal
                key={`share-${seq}`}
                open={modals.share.open}
                onOpenChange={modals.share.setOpen}
                scope={modals.share.scope}
                // An unnamed conversation is shared under its first prompt.
                title={doc.conversationName ?? firstPrompt}
                data={shareData}
                offerLive={sharesData}
                createShare={createShare}
                guest={guest}
                marks={doc.shareMarks}
                snapshot={shareSnapshot}
                publish={
                    admin
                        ? {
                              widgets: visibleWidgets,
                              titleOf: cardTitleOf,
                              snapshot: publicSnapshot,
                          }
                        : undefined
                }
            />
        </>
    );
};

export default StudioModals;
