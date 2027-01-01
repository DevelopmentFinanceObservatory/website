'use client';

import classNames from 'classnames';
import { useLayoutEffect, useState } from 'react';

import LiveNote from '../canvas/LiveNote';
import Whiteboard from '../canvas/Whiteboard';
import CanvasBackdrop from './CanvasBackdrop';
import DownloadDataModal from './DownloadDataModal';
import { whiteboardProps } from './whiteboardProps';
import GuestWall from '../GuestWall';
import { useStudioModel } from '../hooks/studioContext';
import StudioLanding from '../landing/StudioLanding';
import CardInfoPanel from '../modals/CardInfoPanel';
import StudioModals from '../modals/StudioModals';
import styles from '../Studio.module.scss';
import ChatPanel from '../workspace/ChatPanel';
import SaveNotice from '../workspace/SaveNotice';
import RouteArrival from '../workspace/RouteArrival';
import WorkspaceToolbar from '../workspace/WorkspaceToolbar';

import Button from '@/components/atoms/Button/Button';
import FeedbackWidget from '@/components/organisms/FeedbackWidget/FeedbackWidget';
import Header from '@/components/organisms/Header/Header';
import { sharedCardAddress } from '@/lib/studio/cardDownload';
import { isLiveCanvas } from '@/lib/studio/liveCards';
import { themeVars } from '@/lib/studio/theme';

const ClassicShell = () => {
    const model = useStudioModel();
    const {
        shared,
        examples,
        readOnly,
        account,
        solo,
        guest,
        walled,
        guestPrompts,
        phone,
        chat,
        doc,
        save,
        modals,
        landingHistory,
        mode: { current: mode, leaving, inWorkspace, begin, sendDraft, startNew, clear, putAside },
        stage: { sectionRef, theme: derivedTheme, filtersRow, chatShown },
        drafts: {
            query,
            setQuery,
            followDraft,
            setFollowDraft,
            inputRef,
            editTarget,
            setEditTarget,
        },
        view: {
            chatTab,
            setChatTab,
            chatCollapsed,
            setChatCollapsed,
            cardTabs: cardTabItems,
            cardsTab: activeCardsTab,
            setCardsTab,
            showFilters,
        },
        canvas: {
            widgets: visibleWidgets,
            live: liveCanvas,
            liveDataThrough,
            isOnCanvas,
            titleOf: cardTitleOf,
            flyTo: flyToCard,
            add: addWidget,
            remove: removeCard,
        },
        panels: { infoCardId, setInfoCardId, infoWidget, infoCiteLink, citeInfoCard, shareData },
        board: { canUndo, tidy, gather, announceRef },
        arrival,
        routed,
        title,
        firstPrompt,
    } = model;
    const [tidyMessage, setTidyMessage] = useState('');

    useLayoutEffect(() => {
        announceRef.current = setTidyMessage;

        return () => {
            announceRef.current = null;
        };
    }, [announceRef]);

    return (
        <section
            ref={sectionRef}
            className={classNames(
                styles.section,
                filtersRow && styles.filtersRow,
                !solo && (save.notice || isLiveCanvas(liveCanvas)) && styles.noteRow,
                chatShown && styles.chatShown,
            )}
            data-arrival={arrival ? 'route' : undefined}
        >
            <CanvasBackdrop
                className={classNames(
                    mode !== 'start' && styles.canvasDocked,
                    mode !== 'start' && chatCollapsed && styles.canvasWide,
                    solo && styles.canvasSolo,
                )}
            />

            {/* Widgets sit above the clipped pattern in a separate scroll layer, so the grid stays
                a backdrop. */}
            {inWorkspace && (
                <div
                    className={classNames(
                        styles.canvasContent,
                        chatCollapsed && styles.canvasContentWide,
                        solo && styles.canvasContentSolo,
                    )}
                    style={themeVars(derivedTheme) as React.CSSProperties}
                >
                    <Whiteboard
                        {...whiteboardProps(model)}
                        onCardInfo={setInfoCardId}
                        focusedId={infoCardId}
                    />
                </div>
            )}

            <CardInfoPanel
                info={infoWidget?.info ?? null}
                widget={infoWidget}
                open={infoCardId !== null}
                onOpenChange={(next) => !next && setInfoCardId(null)}
                shared={infoWidget && sharedCardAddress(shared, infoWidget.id, model.canvas.live)}
                live={model.canvas.live}
                snapshot={
                    shared?.live === false
                        ? {
                              citeAs: shared.citeAs,
                              servedAt: infoWidget ? shared.servedAt?.[infoWidget.id] : undefined,
                          }
                        : undefined
                }
                canShare={!readOnly}
                citeLink={infoCiteLink}
                onCiteLink={citeInfoCard}
            />

            <DownloadDataModal />

            {inWorkspace && !readOnly && (
                <StudioModals
                    modals={modals}
                    doc={doc}
                    visibleWidgets={visibleWidgets}
                    title={title}
                    firstPrompt={firstPrompt}
                    shareData={shareData}
                    cardTitleOf={cardTitleOf}
                    createShare={save.createShare}
                    shareSnapshot={save.shareSnapshot}
                    publicSnapshot={save.publicSnapshot}
                    guest={guest}
                    onClear={clear}
                    onSignIn={putAside}
                />
            )}

            {/* The conversation's title is in the tools row over the canvas, except on a phone,
                where that row has no room for it and the bar keeps it. */}
            <Header
                variant="studio"
                title={inWorkspace && phone ? title : undefined}
                titleEditable={inWorkspace && phone && !readOnly}
                onEditTitle={modals.title.show}
                onBack={mode === 'start' || readOnly ? undefined : () => startNew()}
                back={!readOnly}
                account={!readOnly}
            >
                {inWorkspace && !readOnly && (
                    <>
                        <Button
                            variant="bordered"
                            className={styles.barExtra}
                            style={{ '--i': 0 } as React.CSSProperties}
                            onClick={() => startNew()}
                        >
                            New Chat
                        </Button>
                        <Button
                            variant="bordered"
                            className={styles.barExtra}
                            style={{ '--i': 1 } as React.CSSProperties}
                            onClick={() => modals.customize.setOpen((prev) => !prev)}
                        >
                            Customize
                        </Button>
                        {account && (
                            <Button
                                variant="dark"
                                wide
                                icon="arrow-up-right"
                                className={styles.barExtra}
                                style={{ '--i': 2 } as React.CSSProperties}
                                onClick={() => modals.share.show({ kind: 'whole' })}
                            >
                                Share
                            </Button>
                        )}
                    </>
                )}
            </Header>

            {!inWorkspace && (
                <StudioLanding
                    query={leaving ? followDraft : query}
                    onQueryChange={leaving ? setFollowDraft : setQuery}
                    onBegin={leaving ? sendDraft : begin}
                    examples={examples}
                    inputRef={inputRef}
                    history={account ? landingHistory.history : null}
                    reading={landingHistory.reading}
                    onOpenSaved={landingHistory.open}
                    leaving={leaving}
                    wall={walled ? <GuestWall prompts={guestPrompts} /> : null}
                />
            )}

            {!readOnly && <FeedbackWidget />}

            {inWorkspace && (
                <div className={styles.workspace}>
                    <WorkspaceToolbar
                        chatTab={chatTab}
                        onChatTab={setChatTab}
                        chatCollapsed={chatCollapsed}
                        onChatCollapsed={setChatCollapsed}
                        cardTabs={showFilters ? cardTabItems : null}
                        cardsTab={activeCardsTab}
                        onCardsTab={setCardsTab}
                        solo={solo}
                        readOnly={readOnly}
                        title={title}
                        onEditTitle={modals.title.show}
                        phone={phone}
                        onNewChat={() => startNew()}
                        onCustomize={() => modals.customize.setOpen((prev) => !prev)}
                        onShare={readOnly ? undefined : () => modals.share.show({ kind: 'whole' })}
                        tidy={!readOnly && visibleWidgets.length > 1 ? tidy : undefined}
                        canUndo={canUndo}
                        tidyMessage={tidyMessage}
                        note={
                            save.notice ? (
                                <SaveNotice kind={save.notice} />
                            ) : isLiveCanvas(liveCanvas) ? (
                                <LiveNote live={liveCanvas} dataThrough={liveDataThrough} />
                            ) : undefined
                        }
                    />
                    <ChatPanel
                        draft={followDraft}
                        onDraftChange={setFollowDraft}
                        editTarget={editTarget}
                        onClearEditTarget={() => setEditTarget(null)}
                        chat={chat}
                        tab={chatTab}
                        collapsed={chatCollapsed}
                        gone={solo}
                        readOnly={readOnly}
                        // The landing's prompt or drawer button has just unmounted, so focus moves
                        // to the follow-up field and a keyboard user does not land on the page
                        // body. Skipped on a phone, where focus opens the keyboard, and on a share,
                        // which opens straight on the workspace.
                        autoFocus={!shared && !phone}
                        wall={walled ? <GuestWall prompts={guestPrompts} /> : null}
                        arrival={routed && <RouteArrival {...routed} />}
                        shareMarks={doc.shareMarks}
                        titles={doc.titles}
                        views={doc.views}
                        onCanvas={isOnCanvas}
                        onGo={flyToCard}
                        onAdd={addWidget}
                        onRemove={removeCard}
                        gather={readOnly ? undefined : gather}
                    />
                </div>
            )}
        </section>
    );
};

export default ClassicShell;
