'use client';

import { useCallback, useState } from 'react';

import type { ShareScope } from './ShareModal';

/**
 * `seq` is bumped on every opening and keys the modals, so their fields remount from the prefill on
 * open only. A modal stays mounted through its close animation, since Radix needs the node to play
 * data-state="closed".
 */
export const useStudioModals = () => {
    const [seq, setSeq] = useState(0);
    const bump = () => setSeq((n) => n + 1);

    const [textCardOpen, setTextCardOpen] = useState(false);
    const [editingTextId, setEditingTextId] = useState<string | null>(null);
    const [cardTitleOpen, setCardTitleOpen] = useState(false);
    const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
    const [noteOpen, setNoteOpen] = useState(false);
    const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
    const [titleOpen, setTitleOpen] = useState(false);
    const [shareOpen, setShareOpen] = useState(false);
    const [shareScope, setShareScope] = useState<ShareScope>({ kind: 'whole' });
    const [customizeOpen, setCustomizeOpen] = useState(false);
    const [clearOpen, setClearOpen] = useState(false);

    const openTextCard = (id: string | null) => {
        setEditingTextId(id);
        bump();
        setTextCardOpen(true);
    };

    const openCardTitle = (id: string) => {
        setEditingTitleId(id);
        bump();
        setCardTitleOpen(true);
    };

    const openNote = (id: string) => {
        setEditingNoteId(id);
        bump();
        setNoteOpen(true);
    };

    const openTitle = () => {
        bump();
        setTitleOpen(true);
    };

    const openShare = (scope: ShareScope) => {
        setShareScope(scope);
        bump();
        setShareOpen(true);
    };

    const openClear = () => {
        bump();
        setClearOpen(true);
    };

    const closeAll = useCallback(() => {
        setTitleOpen(false);
        setCustomizeOpen(false);
        setTextCardOpen(false);
        setEditingTitleId(null);
        setCardTitleOpen(false);
        setEditingNoteId(null);
        setNoteOpen(false);
        setClearOpen(false);
    }, []);

    return {
        seq,
        textCard: {
            open: textCardOpen,
            setOpen: setTextCardOpen,
            editingId: editingTextId,
            show: openTextCard,
        },
        cardTitle: {
            open: cardTitleOpen,
            setOpen: setCardTitleOpen,
            editingId: editingTitleId,
            show: openCardTitle,
        },
        note: { open: noteOpen, setOpen: setNoteOpen, editingId: editingNoteId, show: openNote },
        title: { open: titleOpen, setOpen: setTitleOpen, show: openTitle },
        share: { open: shareOpen, setOpen: setShareOpen, scope: shareScope, show: openShare },
        customize: { open: customizeOpen, setOpen: setCustomizeOpen },
        clear: { open: clearOpen, setOpen: setClearOpen, show: openClear },
        closeAll,
    };
};

export type StudioModalsState = ReturnType<typeof useStudioModals>;
