/**
 * Recorded from dfo-apis's v2 app (fixtures/recorded/slot-edit-journey.json). Typed here so tsc
 * fails when a body does not fit ../types.ts; fixtures.test.ts checks each against the contract.
 */

import journey from './fixtures/recorded/slot-edit-journey.json' with { type: 'json' };

import type { Answer, OptionPage } from '../types.ts';
import type { Widened } from './fixtureTypes.ts';

export type RecordedExchange = {
    method: string;
    path: string;
    params?: Record<string, string>;
    body?: unknown;
    status: number;
    response: unknown;
};

const { exchanges } = journey;

const answers = {
    base: exchanges.baseAnswer.response,
    health: exchanges.healthAnswer.response,
    generalHealth: exchanges.generalHealthAnswer.response,
} satisfies Record<string, Widened<Answer>>;

const options = {
    basePurpose: exchanges.basePurposeOptions.response,
    healthPurpose: exchanges.healthPurposeOptions.response,
    healthProvider: exchanges.healthProviderOptions.response,
} satisfies Record<string, Widened<OptionPage>>;

export const recordedExchanges: Record<string, RecordedExchange> = exchanges;

export const recordedAnswer = (name: keyof typeof answers): Answer =>
    answers[name] as unknown as Answer;

export const recordedOptions = (name: keyof typeof options): OptionPage =>
    options[name] as unknown as OptionPage;
