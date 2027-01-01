import { isCloudSqlConfigured } from '../../../db/connection';
import { feedback } from '../../../db/schema';
import { db } from '@/lib/db';

// With no database configured, storage is off and the route relies on the notification sinks alone.

export const storageConfigured = (): boolean =>
    isCloudSqlConfigured() || Boolean(process.env.DATABASE_URL);

export interface FeedbackRecord {
    message: string;
    email: string | null;
    page: string | null;
    userAgent: string | null;
}

export const storeFeedback = async (record: FeedbackRecord): Promise<number> => {
    const rows = await db
        .insert(feedback)
        .values({
            message: record.message,
            email: record.email,
            page: record.page,
            userAgent: record.userAgent,
        })
        .returning({ id: feedback.id });
    return rows[0].id;
};
