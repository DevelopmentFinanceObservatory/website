import { NextResponse } from 'next/server';

import { adminFrom } from '@/lib/apiKeys/settings';
import { getUser } from '@/lib/auth/session';

// Only for the menu's link: the admin page and actions check the gate themselves. A route, since
// the prototypes app's static export refuses server actions.
export const GET = async () => {
    const admin = adminFrom(await getUser(), process.env.ADMIN_EMAILS) !== null;

    return NextResponse.json({ admin }, { headers: { 'cache-control': 'private, no-store' } });
};
