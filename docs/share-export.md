# Old shares

dfo-apis has every share. It imported those of the website's old `share` table once, each under its 8-character id, so every `/s/<id>` and `/embed/<id>` link keeps working. This page says what a share's payload contains, how the owners of shares reach dfo-apis, and how the old table is erased.

## What a share contains

- **A search share** has `query` and `parts`, one for each `share_ref` row, and no slots. A live one has no versions and replays its definitions. A snapshot has each part's `content_version`, and `artifact_digest` unless it was made before the website stored one.
- **A canvas or card share** has the stored canvas as its payload. Each data card with a component reference gets a slot, in the order the canvas shows them (`slotCanvas` in `src/lib/chat/sharePayload.ts`). The card then keeps only its place and shape, and its numbers, title, and source come from the slot's component revision.
- **A conversation share** is a snapshot. An imported one keeps its cards as stored, with no slots. One that the website makes has slots as a snapshot canvas does.

A snapshot keeps its other cards as stored, with their numbers. That covers cards without a component reference, and those after the first 24, the most that dfo-apis takes for a new share. In a live share every data card is emptied, shown or not, because a live page shows none of the numbers stored with the share.

## Reconcile owners during the v2 transition

For shares made since shares moved to dfo-apis, only the website knows the owner, in `share_token`. Until the API has the owner, nobody can edit the share's page.

1. Write the owners to a new object, as an execution of the Library share check Job: `--args=dist/collect-identity-references.cjs,--share-owners,--out,gs://<bucket>/website-identity-references/<name>.json`. The Job's account may create objects under that prefix of the Datasets working bucket. Locally, run `node db/collect-identity-references.ts --share-owners --out OUTPUT.json`. The file has share ids and owners, and no write token.
1. Give the address to the API's maintenance Job: `--args=admin,map-components,--drain,--owner-export,gs://<bucket>/website-identity-references/<name>.json`. It leaves pages already managed by v2 alone.
1. Check that a signed-in test owner can edit their page, and that a second account cannot.

Do this before people can edit mapped pages, again for new shares while both versions serve, and once more after legacy writes stop. Keep the file out of logs and source control, and delete it afterwards.

## Erase the old table

The old `share` and `share_ref` rows keep the title and content of a share after it is taken down in dfo-apis. No page reads them. Erasing them cannot be undone, and no deployment does it.

1. List them, as an execution of the Library share check Job: `--args=dist/erase-old-shares.cjs,--out,gs://<bucket>/website-identity-references/<name>.json`. The object has each share's id and creation date, and an id opens its share, so delete the object at the end.
1. Check that dfo-apis has each one: its maintenance Job with `--args=admin,check-old-shares,gs://<bucket>/website-identity-references/<name>.json`. It passes when it exits 0, with `missing` 0 and `different` 0. A share taken down there counts as copied.
1. Erase them: `--args=dist/erase-old-shares.cjs,--erase,<checked>`, with the `checked` value of the `old_shares_checked` line. The run keeps every row unless the table has exactly the shares that were checked. When an account was deleted in between, start again at step 1.

`shares` on the `old_shares_erased` line equals `shares` on the other two lines. Backups of the database keep the rows until they expire.
