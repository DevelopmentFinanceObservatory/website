# /// script
# requires-python = ">=3.12"
# dependencies = ["development-finance"]
# [tool.uv.sources]
# development-finance = { path = "../../../vendor/development_finance-0.12.0-py3-none-any.whl" }
# ///
"""The refs step in Python, run by hand with `pnpm data <slug>`.

It asks DFO each of QUESTIONS and writes the dataset each answer names, with its definition, to
refs.json, which git keeps as the page's query config and the page's build reads
(../_lib/build.ts). Asking stores the definition with DFO. A definition never changes, so the step
runs again only for another question. A definition edited or written by hand goes to DFO with
`pnpm register <slug>`.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import dfo

# The question behind each read. `deriveSeries` (../_lib/build.ts) takes rows by
# `financingProvider`, which this answer has.
QUESTIONS = {"series": "OECD headline ODA by provider"}
REFS = Path(__file__).with_name("refs.json")

data = {}

# Without a key the client calls the API anonymously, under a per-IP quota.
with dfo.Client(data_api="v2") as client:
    for key, question in QUESTIONS.items():
        answer = client.search(question)
        print(answer)
        dataset = answer.fetch()
        [member] = dataset.ref.members
        stored = client.request("GET", f"/datasets/{member.dataset}").json()
        data[key] = {
            "dataset": member.dataset,
            "question": question,
            "sentence": dataset.sentence,
            "definition": stored["definition"],
        }

# ISO 8601 in UTC with a Z, as the TypeScript step writes it.
retrieved = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
envelope = {
    "provenance": {
        "sdk": f"development-finance=={dfo.__version__}",
        "query": "__SLUG__ reads",
        "retrieved": retrieved,
    },
    "data": data,
}
REFS.write_text(json.dumps(envelope, indent=2, ensure_ascii=False) + "\n")
print(f"Wrote {REFS}.")
