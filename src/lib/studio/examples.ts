import type { PromptSource } from './wire.ts';

/**
 * The page draws EXAMPLES_SHOWN of these on the server, so the HTML and the hydrated page agree.
 */
export const EXAMPLE_PROMPTS = [
    'Compare per capita health spending in Kenya, Niger, and Liberia',
    'What does G7 aid data for the latest year look like?',
    'Compare under-5 mortality rates in Sierra Leone and Nigeria',
    'How much does the DRC spend to service its debt each year since 2008?',
    "Show me Zimbabwe's debt composition held in different currencies",
    'Compare remittances to Nigeria, Ethiopia and South Africa since 2015',
    'Give me a comprehensive overview of health spending in Kenya',
    'What share of the ODA Kenya receives goes to health?',
    'Which donor gave Kenya the most ODA in each year from 2018 to 2022?',
    "Show Kenya's and Nigeria's external debt as a share of GDP over time",
] as const;

/** Specific enough that the agent answers it outright without asking what is meant. */
export const DATA_AVAILABILITY_PROMPT =
    'What data is available in DFO? Give me an overview of the datasets, publishers, countries and years covered, so I can ask about what interests me.';

export const EXAMPLES_SHOWN = 3;

export const pickExamples = (
    pool: readonly string[] = EXAMPLE_PROMPTS,
    count = EXAMPLES_SHOWN,
    random: () => number = Math.random,
): string[] => {
    const deck = [...pool];
    const drawn = Math.min(count, deck.length);

    for (let i = 0; i < drawn; i++) {
        const j = i + Math.floor(random() * (deck.length - i));

        [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }

    return deck.slice(0, drawn);
};

/** How a question came from Data search: `example` for a Data search example, `route_auto` for the
 *  search API's automatic move to Studio, and `route_offer` for a click on its Studio offer. */
export const HANDOFF_VIA_PARAM = 'via';

/** The trace id of the search a routed question came from, so the way-back event joins the search
 *  API's log. */
export const HANDOFF_TRACE_PARAM = 'trace';

export const routedArrival = (
    params: URLSearchParams,
): { question: string; traceId: string | null } | null => {
    const question = questionParam(params, 'q');

    return question && params.get(HANDOFF_VIA_PARAM) === 'route_auto'
        ? { question, traceId: params.get(HANDOFF_TRACE_PARAM) }
        : null;
};

export const HANDOFF_EXAMPLE_PARAM = 'example';

export const handoffPromptSource = (params: URLSearchParams): PromptSource | undefined =>
    params.get(HANDOFF_VIA_PARAM) === 'example' || params.get(HANDOFF_EXAMPLE_PARAM) === '1'
        ? 'search_example'
        : undefined;

export const STUDIO_DRAFT_PARAM = 'draft';

export const questionParam = (params: URLSearchParams, param: string): string | null =>
    params.get(param)?.trim() || null;

/** The URL that replaces a guest's arrival URL once its turn starts, so Back, Forward, a reload or
 *  a copied link opens the landing with the question unsent and spends no second prompt. */
export const arrivalDraftHref = (params: URLSearchParams): string | null => {
    const question = questionParam(params, 'q');

    return question && `/studio?${new URLSearchParams({ [STUDIO_DRAFT_PARAM]: question })}`;
};
