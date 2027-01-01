import { createTopic, topics } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// Admins only (lib/library/access has the gate).

export const GET = (request: Request) => topics(request, libraryAdminDeps);

export const POST = (request: Request) => createTopic(request, libraryAdminDeps);
