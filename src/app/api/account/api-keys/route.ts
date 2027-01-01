import { createKey, listKeys } from '@/lib/apiKeys/account';

// Routes, since the prototypes app's static export refuses server actions.

export const GET = (request: Request) => listKeys(request);

export const POST = (request: Request) => createKey(request);
