import { edit, remove, stored } from '@/lib/library/admin';
import { libraryAdminDeps } from '@/lib/library/server';

// Admins only (lib/library/access has the gate).

type Context = { params: Promise<{ id: string }> };

export const GET = async (request: Request, { params }: Context) =>
    stored(request, (await params).id, libraryAdminDeps);

export const PATCH = async (request: Request, { params }: Context) =>
    edit(request, (await params).id, libraryAdminDeps);

export const DELETE = async (request: Request, { params }: Context) =>
    remove(request, (await params).id, libraryAdminDeps);
