import type { ComponentProps, ComponentType } from 'react';

import type DataSearchV2 from '../../components/organisms/DataSearch/DataSearchV2.tsx';
import type { SearchShareMode, SearchSharePart } from './searchShareRequest.ts';

export type SearchCompatibility = {
    loadEditor: () => Promise<ComponentType<
        ComponentProps<typeof DataSearchV2> & { guestVerificationRequired?: boolean }
    > | null>;
    writeShare:
        | ((
              incoming: Headers,
              userId: string | null,
              mode: SearchShareMode,
              query: string,
              parts: SearchSharePart[],
          ) => Promise<{ id: string }>)
        | null;
};

/** The viewer and v2 Search are served elsewhere, including in the retired build. */
export const legacySearch: SearchCompatibility = {
    loadEditor: async () => null,
    writeShare: null,
};
