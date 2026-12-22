"""Rebuild corpus.tar.gz beside this file with the dfo-docs publisher.

Run from a dfo-docs checkout's environment, so the archive is the producer's own:

    uv run --project <dfo-docs checkout> python src/lib/docs/test/fixtures/producer/regenerate.py

The script writes a small registry to a temporary directory (a home page, two guide
pages, a Technical blog whose only essay is a draft, and a roadmap with one empty
track), builds its site corpus with
`dfo_docs.cli.main --site-out`, and archives that corpus with
`dfo_docs.publish.read_corpus` and `build_archive`, as a publish does. The corpus
version carries the build time and the dfo-docs commit, so each run gives new bytes.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

from dfo_docs.cli import main
from dfo_docs.publish import build_archive, read_corpus

OUT = Path(__file__).resolve().parent / "corpus.tar.gz"

REGISTRY = {
    "sources.yaml": "sources: []\n",
    "hub.yaml": (
        "title: DFO Docs\n"
        "tabs:\n"
        "  - title: Learn\n    icon: note\n    paths: [guide]\n"
        "  - title: Blog\n    icon: edit\n    paths: [tech-blog]\n"
        "nav:\n"
        "  - title: Home\n    page: index.md\n"
        "  - title: Guide\n    children:\n"
        "      - title: Start\n        page: guide/start.md\n"
        "      - title: Next\n        page: guide/next.md\n"
        "  - page: tech-blog/index.md\n    children:\n"
        "      - title: First\n        page: tech-blog/first.md\n"
    ),
    "content/hub/index.md": (
        "---\n"
        "template: home\n"
        "home:\n"
        "    heading: What do you want to do?\n"
        "    jobs:\n"
        "        - name: Learn\n"
        "          title: Learn the basics\n"
        "          lede: Start here.\n"
        "          pages: [guide/start, guide/next]\n"
        "    connect:\n"
        "        title: Connect\n"
        "        text: One address.\n"
        "        pages: []\n"
        "---\n\n# Home\n\nStart with [the guide](guide/start.md).\n"
    ),
    "content/hub/guide/start.md": (
        "---\ndescription: Start here.\n---\n\n# Start\n\n"
        '!!! warning "Mind the gap"\n    Figures before 2010 use an older sector list.\n\n'
        "Read [the next page](next.md).\n"
    ),
    "content/hub/guide/next.md": "# Next\n\nBack to [the start](start.md).\n",
    "content/hub/tech-blog/index.md": "---\ntemplate: essay-index\n---\n\n# Blog\n",
    "content/hub/tech-blog/first.md": (
        "---\ndescription: Why.\ntemplate: essay\ndate: 2026-12-03\n"
        "tags: [data model]\nstatus: draft\n---\n\n# First\n\nA draft essay.\n"
    ),
    "roadmap/index.yaml": "- id: data\n  label: Data\n",
    "roadmap/data.yaml": "track: data\ncategories: []\nentries: []\n",
    "required-pages.yaml": "pages:\n  - path: ''\n  - path: guide/start\n",
    "redirects.yaml": "redirects: []\n",
    "baseline-urls.yaml": "pages: []\nfiles: []\n",
}


def regenerate() -> int:
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        registry = root / "registry"
        for name, text in REGISTRY.items():
            (registry / name).parent.mkdir(parents=True, exist_ok=True)
            (registry / name).write_text(text)
        site = root / "site"
        argv = ["--repo-root", str(registry), "--out", str(root / "out")]
        code = main([*argv, "--site-out", str(site)])
        if code != 0:
            print(f"the dfo-docs build exited {code}", file=sys.stderr)
            return code
        OUT.write_bytes(build_archive(read_corpus(site)))
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(regenerate())
