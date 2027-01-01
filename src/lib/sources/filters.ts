import type { DataCommonsRef } from '../search/types.ts';

export type Filterable = {
    title: string;
    family: string;
    publisher: string | null;
    dataCommons: DataCommonsRef;
};
