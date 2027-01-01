import styles from './LoadStatus.module.scss';

import Button from '@/components/atoms/Button/Button';
import Spinner from '@/components/atoms/Spinner/Spinner';
import type { OriginSwitch } from '@/lib/graphExplorer/explore';
import { BUILDING, waitText, type Loadable } from '@/lib/graphExplorer/load';

type Subject = 'model' | OriginSwitch;

const WORDS: Readonly<Record<Subject, { loading: string; failed: string }>> = {
    model: { loading: 'Loading the DFO model.', failed: 'The model could not be loaded' },
    base: {
        loading: 'Loading base Data Commons terms.',
        failed: 'Base Data Commons terms could not be loaded',
    },
    un: {
        loading: 'Loading UN System Data Commons terms.',
        failed: 'UN System Data Commons terms could not be loaded',
    },
};

type LoadStatusProps = {
    state: Exclude<Loadable<unknown>, { status: 'ready' }>;
    onRetry: () => void;
    subject?: Subject;
};

const LoadStatus = ({ state, onRetry, subject = 'model' }: LoadStatusProps) => {
    if (state.status === 'failed') {
        const building = state.reason === 'build_timeout';
        return (
            <div className={styles.status} role="alert">
                <h1 className={styles.title} tabIndex={-1}>
                    {building ? `The Graph API is still ${BUILDING}` : WORDS[subject].failed}
                </h1>
                <p className={styles.message}>{building ? state.message : state.explanation}</p>
                <div>
                    <Button onClick={onRetry}>Try Again</Button>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.status} role="status">
            <Spinner size={24} label="Loading" />
            <p className={styles.message}>
                {state.waiting === null
                    ? WORDS[subject].loading
                    : waitText(state.waiting.retryInMs, state.waiting.cause)}
            </p>
        </div>
    );
};

export default LoadStatus;
