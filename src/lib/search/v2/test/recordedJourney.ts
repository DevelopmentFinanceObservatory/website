/**
 * The slot edit journey recorded from dfo-apis's v2 app
 * (fixtures/recorded/slot-edit-journey.json; its `source` names the apis
 * commit and contract): route 4's health aid answer with a `crsPurpose` slot,
 * route 7's options of that slot and of the provider role, route 5's dataset
 * for each item's edit, and route 4's answer for the stored dataset. Typed
 * here so tsc fails when a recorded body does not fit ../types.ts;
 * fixtures.test.ts checks each body against the contract.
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

/** Every recorded exchange, by name. */
export const recordedExchanges: Record<string, RecordedExchange> = exchanges;

/** Route 4's recorded answer `name`. */
export const recordedAnswer = (name: keyof typeof answers): Answer =>
    answers[name] as unknown as Answer;

/** Route 7's recorded page `name`. */
export const recordedOptions = (name: keyof typeof options): OptionPage =>
    options[name] as unknown as OptionPage;
