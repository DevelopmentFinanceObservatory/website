'use client';

import styles from './DataSearch.module.scss';

import Button from '@/components/atoms/Button/Button';

export type DepartureItem = {
    key: string;
    prefix: string | null;
    text: string;
    action: { label: string; run: () => void; studio: boolean } | null;
};

const DepartureList = ({ items }: { items: DepartureItem[] }) => {
    if (items.length === 0) return null;

    return (
        <ul className={styles.departures}>
            {items.map(({ key, prefix, text, action }) => {
                const sentence = `${prefix ? `${prefix}: ` : ''}${text}`;

                if (action?.studio) {
                    return (
                        <li key={key} className={styles.departureStudio}>
                            <span>{sentence}</span>
                            <Button icon="arrow" onClick={action.run}>
                                {action.label}
                            </Button>
                        </li>
                    );
                }

                return (
                    <li key={key}>
                        {sentence}
                        {action && (
                            <>
                                {' '}
                                <button
                                    type="button"
                                    className={styles.departureAction}
                                    onClick={action.run}
                                >
                                    {action.label}
                                </button>
                            </>
                        )}
                    </li>
                );
            })}
        </ul>
    );
};

export default DepartureList;
