import { useSyncExternalStore } from 'react';

import { noGuestCheck, readGuestCheck, subscribeGuestCheck } from './guestCheck.ts';

export const useGuestCheck = () =>
    useSyncExternalStore(subscribeGuestCheck, readGuestCheck, noGuestCheck);
