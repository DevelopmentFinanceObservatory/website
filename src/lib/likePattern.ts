/** Postgres's default escape is `\`, so no ESCAPE clause is needed. */
export const likeLiteral = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export const likeContaining = (value: string): string => `%${likeLiteral(value)}%`;
