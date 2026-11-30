import { createTopic, topics } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// GET  /api/library/topics → { topics }, every topic's label
// POST /api/library/topics { label } → { topics }, with the new one
// Admins only (lib/library/access has the gate).

export const GET = (request: Request) => topics(request, libraryAdminDeps);

export const POST = (request: Request) => createTopic(request, libraryAdminDeps);
