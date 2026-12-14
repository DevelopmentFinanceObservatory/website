import { setKeyOrigins } from '@/lib/apiKeys/account';

type Params = { params: Promise<{ keyId: string }> };

// PUT /api/account/api-keys/:keyId/origins { allowedOrigins } → { allowedOrigins } as stored,
// 400 for a secret key or a list that is not 1 to 20 origins, 404 for a key that is not the caller's

export const PUT = async (request: Request, { params }: Params) =>
    setKeyOrigins(request, (await params).keyId);
