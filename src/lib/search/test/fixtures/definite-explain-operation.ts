/* eslint-disable @typescript-eslint/no-explicit-any -- reads the raw wire envelope of another fixture */
/**
 * Two `/api/search/resolve` resolutions for one question with an `explain`
 * operation, before and after the user edits its place and year:
 *
 * - `definiteExplainOperation`: "Why did the population of Ethiopia fall in
 *   2023?", one definite part on Ethiopia in 2023 carrying the `explain`
 *   operation.
 * - `definiteExplainEdited`: the `dataset_resubmit` answer once the user
 *   has changed the place to Kenya and the year to 2022. The edit carries
 *   the operation back, so the part keeps it.
 *
 * Built from definite-single.ts: each spec is that capture's spec with its
 * place and window rewritten, and its `sentence_plan` place and year tokens
 * and `rendered_sentence` rewritten to match. The spec ids are made up; the
 * site never recomputes one.
 */

import { definiteSingle } from './definite-single.ts';

const source = definiteSingle as any;
const [sourcePart] = source.parts;

const explain = { verb: 'explain', phrase: 'why did it fall', over: null };

const populationAt = (specId: string, place: { dcid: string; label: string }, year: number) => {
    const { definition, resolved } = structuredClone(sourcePart.spec);
    const window = { start_year: year, end_year: year };

    definition.spec_id = specId;
    definition.identity.entities = { observationAbout: [place.dcid] };
    definition.identity.requested_window = { kind: 'range', ...window };
    resolved.entities = [{ ...resolved.entities[0], ref: place.dcid, label: place.label }];
    resolved.coverage.window = window;
    resolved.sentence_plan = resolved.sentence_plan.map((token: any) =>
        token.binding_ref === 'where:'
            ? { ...token, text: place.label }
            : token.binding_ref === 'when:'
              ? { ...token, text: `in ${year}` }
              : token,
    );
    resolved.rendered_sentence = resolved.sentence_plan.map((token: any) => token.text).join('');

    return { spec_id: specId, definition, resolved };
};

const sentence = (place: string, year: number) =>
    `Total population in ${place} in ${year}, according to 4 sources.`;

const query = 'Why did the population of Ethiopia fall in 2023?';

export const definiteExplainOperation: unknown = {
  "schema_version": source.schema_version,
  "kind": "resolution",
  "query_echo": {
    ...source.query_echo,
    "raw_query": query,
    "normalized_query": query
  },
  "diagnostics": source.diagnostics,
  "parts": [
    {
      "variable_text": sourcePart.variable_text,
      "warnings": [],
      "restatement": {
        "variable_text": "population",
        "entities": [{ "text": "Ethiopia" }],
        "time_text": "2023"
      },
      "operations": [explain],
      "status": "definite",
      "spec": populationAt(
        "spec_a9a3239465e5ea43cfd0fb4f9b2e0261",
        { dcid: "country/ETH", label: "Ethiopia" },
        2023
      )
    }
  ],
  "status": "definite",
  "rendered_sentence": sentence("Ethiopia", 2023),
  "sentence_plan": [{ "kind": "text", "text": sentence("Ethiopia", 2023), "segment": "heading" }]
};

export const definiteExplainEdited: unknown = {
  "schema_version": source.schema_version,
  "kind": "resolution",
  "query_echo": {
    "entry_path": "dataset_resubmit",
    "extract_skipped": true
  },
  "diagnostics": source.diagnostics,
  "parts": [
    {
      "variable_text": sourcePart.variable_text,
      "warnings": [],
      "restatement": null,
      "operations": [explain],
      "status": "definite",
      "spec": populationAt(
        "spec_5b64672651da42cf4fd87664c7723c59",
        { dcid: "country/KEN", label: "Kenya" },
        2022
      )
    }
  ],
  "status": "definite",
  "rendered_sentence": sentence("Kenya", 2022),
  "sentence_plan": [{ "kind": "text", "text": sentence("Kenya", 2022), "segment": "heading" }]
};
