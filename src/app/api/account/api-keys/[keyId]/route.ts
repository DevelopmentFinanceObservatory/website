import { deleteKey } from '@/lib/apiKeys/account';

type Params = { params: Promise<{ keyId: string }> };

export const DELETE = async (request: Request, { params }: Params) =>
    deleteKey(request, (await params).keyId);
