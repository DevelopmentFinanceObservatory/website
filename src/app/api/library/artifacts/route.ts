import { publish } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// Admins only (lib/library/access has the gate).

export const POST = (request: Request) => publish(request, libraryAdminDeps);
