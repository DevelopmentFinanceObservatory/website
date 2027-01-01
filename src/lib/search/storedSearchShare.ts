import { getShare } from '@/lib/chat/shareStore';
import { searchShareOf } from './searchSharePayload.ts';
import type { SearchShare } from './searchShare.ts';

/** Null for no share or a share of another kind. */
export const getSearchShare = async (id: string): Promise<SearchShare | null> => {
    const record = await getShare(id);

    return record && searchShareOf(record);
};
