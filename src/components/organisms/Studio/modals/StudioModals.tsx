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
    visibleWidgets: Widget[];
    title: string;
    firstPrompt: string;
    shareData: ShareDatum[];
    createShare: ShareLinkDeps['createShare'];
    shareSnapshot: () => SavedConversation | null;
    publicSnapshot: () => Promise<SavedConversation | null>;
    guest?: boolean;
    onClear: () => void;
    onSignIn: () => boolean;
    cardTitleOf: (id: string) => string;
};

/**
 * Every Studio dialog, wired to the canvas document. Each is keyed per opening (modals.seq), so its
 * fields start from the right prefill and the node survives its close animation.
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
