import { publish } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// POST /api/library/artifacts → { slug }, the artifact published from a Studio
// canvas or card, with the share the Library makes for it.
// Admins only (lib/library/access has the gate).

export const POST = (request: Request) => publish(request, libraryAdminDeps);
