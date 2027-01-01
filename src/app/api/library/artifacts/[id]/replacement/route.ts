import { replace } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// The artifact a withdrawn one's address links to. Admins only (lib/library/access has the gate).

type Context = { params: Promise<{ id: string }> };

export const PUT = async (request: Request, { params }: Context) =>
    replace(request, (await params).id, libraryAdminDeps);
