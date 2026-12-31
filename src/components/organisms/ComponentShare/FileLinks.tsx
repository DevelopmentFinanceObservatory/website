'use client';

import { type MouseEvent, useState } from 'react';

import { useLeaveSignal } from '@/hooks/useLeaveSignal';
import { downloadBlob, followsNatively } from '@/lib/download';
import type { DatasetFormat } from '@/lib/search/searchClient';
import { CardDownloadError, cardDownloadMessage, fetchDataFile } from '@/lib/studio/cardDownload';

import styles from './ComponentShare.module.scss';

export type FileLink = { href: string; name: string; format: DatasetFormat; fileName: string };

/** Links to the files of a card titled `of`. A click fetches the file in the page, which waits for
 *  one still being written and says why one is refused. Before the page's scripts load, or without
 *  them, each is a plain link to its file. */
export const FileLinks = ({ files, of }: { files: FileLink[]; of: string }) => {
    const [status, setStatus] = useState('');
    const leaveSignal = useLeaveSignal();

    const download = async (
        event: MouseEvent,
        { href, name, format, fileName: fallbackName }: FileLink,
    ) => {
        if (followsNatively(event)) return;

        event.preventDefault();

        const signal = leaveSignal();

        setStatus(`Preparing ${name}…`);

        try {
            const { blob, fileName } = await fetchDataFile(href, { format, fallbackName, signal });

            if (signal.aborted) return;

            downloadBlob(blob, fileName);
            setStatus('');
        } catch (error) {
            if (signal.aborted) return;

            setStatus(
                error instanceof CardDownloadError ? error.message : cardDownloadMessage(null),
            );
        }
    };

    return (
        <>
            <ul className={styles.downloads}>
                {files.map((file) => (
                    <li key={file.name}>
                        <a
                            href={file.href}
                            download
                            onClick={(event) => void download(event, file)}
                        >
                            {file.name}
                            {of && <span className={styles.srOnly}> for {of}</span>}
                        </a>
                    </li>
                ))}
            </ul>
            <p role="status" className={styles.fileStatus}>
                {status}
            </p>
        </>
    );
};
