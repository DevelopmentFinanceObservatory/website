import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { fromWebToken } from '@aws-sdk/credential-providers';
import nodemailer, { type Transporter } from 'nodemailer';

import { mintIdToken } from '../googleIdToken.ts';

/**
 * The deployed mail transport: the Amazon SES v2 API, signed with temporary credentials for
 * SES_ROLE_ARN. No AWS secret exists. AWS STS trades the Cloud Run service account's Google ID
 * token for the credentials, and the role's trust policy names that service account and requires
 * the audience SES_TOKEN_AUDIENCE, which differs per environment.
 *
 * The SES client keeps the credentials until five minutes before they expire, so it and the
 * transport must live as long as the process.
 */

/** Shows in the role owner's CloudTrail. */
export const ROLE_SESSION_NAME = 'dfo-website';

export type SesDeps = {
    idToken?: (audience: string) => Promise<string>;
    stsEndpoint?: string;
    sesEndpoint?: string;
    /** Per STS or SES request, in ms. Tests shorten it. */
    requestTimeout?: number;
};

type CredentialOptions = Parameters<ReturnType<typeof fromWebToken>>[0];

export const sesTransport = (
    { roleArn, region, tokenAudience }: { roleArn: string; region: string; tokenAudience: string },
    {
        idToken = async (audience) => (await mintIdToken(audience)).token,
        stsEndpoint,
        sesEndpoint,
        requestTimeout = 10_000,
    }: SesDeps = {},
): Transporter => {
    // A sign-in code is sent while the visitor waits. Each request fails after 10 s (the handler
    // only warns unless throwOnRequestTimeout is set) and is tried once more, so a send takes at
    // most about 20 s, and about 46 s when it also refreshes the credentials.
    const network = {
        region,
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 5_000, requestTimeout, throwOnRequestTimeout: true },
    };

    const credentials = async (options?: CredentialOptions) =>
        fromWebToken({
            roleArn,
            roleSessionName: ROLE_SESSION_NAME,
            webIdentityToken: await idToken(tokenAudience),
            clientConfig: { ...network, ...(stsEndpoint && { endpoint: stsEndpoint }) },
        })(options);

    const sesClient = new SESv2Client({
        ...network,
        ...(sesEndpoint && { endpoint: sesEndpoint }),
        credentials,
    });

    return nodemailer.createTransport({ SES: { sesClient, SendEmailCommand } });
};
