'use client';

import { type MouseEvent, useEffect, useRef, useState } from 'react';

import { downloadBlob, followsNatively } from '@/lib/download';
import type { DatasetFormat } from '@/lib/search/searchClient';
import { CardDownloadError, cardDownloadMessage, fetchDataFile } from '@/lib/studio/cardDownload';

import styles from './ComponentShare.module.scss';

export type FileLink = { href: string; name: string; format: DatasetFormat; fileName: string };

/** Links to the files of a card titled `of`. A click fetches the file in the page, which waits for
 *  one still being written and says why one is refused. Before the page's scripts load, or without
 *  them, each is a plain link to its file. */
export const FileLinks = ({ files, of }: { files: FileLink[]; of: string }) => {
    // What is said of each file, by its name.
    const [said, setSaid] = useState<Record<string, string>>({});
    const preparing = useRef(new Set<string>());
    const leave = useRef<AbortController | null>(null);

    useEffect(() => {
        const controller = new AbortController();

        leave.current = controller;

        return () => controller.abort();
    }, []);

    const download = async (
        event: MouseEvent,
        { href, name, format, fileName: fallbackName }: FileLink,
    ) => {
        if (followsNatively(event)) return;

        event.preventDefault();

        if (preparing.current.has(name)) return;

        const signal = leave.current?.signal;
        const say = (text: string) => setSaid((prev) => ({ ...prev, [name]: text }));

        preparing.current.add(name);
        say(`Preparing ${name}…`);

        try {
            const { blob, fileName } = await fetchDataFile(href, { format, fallbackName, signal });

            if (signal?.aborted) return;

            downloadBlob(blob, fileName);
            say('');
        } catch (error) {
            if (signal?.aborted) return;

            const why =
                error instanceof CardDownloadError ? error.message : cardDownloadMessage(null);

            say(`${name}: ${why}`);
        } finally {
            preparing.current.delete(name);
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
            <div role="status" className={styles.fileStatus}>
                {files.map(({ name }) => said[name] && <p key={name}>{said[name]}</p>)}
            </div>
        </>
    );
};
