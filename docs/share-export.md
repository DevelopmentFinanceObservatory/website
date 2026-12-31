# Old shares

dfo-apis holds every share. It imported those of the website's old `share` table once, each under its 8-character id, so every `/s/<id>` and `/embed/<id>` link keeps working. This page says what an imported share holds, how the owners of shares reach dfo-apis, and how the old table is erased.

## Where each stored share lands

| Stored share                            | `mode`     | `slots`                                                  | `payload`                                                           |
| --------------------------------------- | ---------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| Search, mode `live` or null             | `live`     | `[]`                                                     | `query` and `parts`                                                 |
| Search, mode `snapshot`                 | `snapshot` | `[]`                                                     | `query` and `parts`, each part with its `content_version`           |
| Canvas or card, mode `live`             | `live`     | every data card on the canvas                            | the stored copy, slotted cards held                                 |
| Canvas or card, mode `snapshot` or null | `snapshot` | every data card on the canvas with a component reference | the stored copy, slotted cards held, the other data cards as stored |
| Conversation, mode `snapshot` or null   | `snapshot` | `[]`                                                     | the stored copy                                                     |

A search share's `query` is `share.data.query`, or the title when the row has none, as `getSearchShare` reads it. Its `parts` are the share's `share_ref` rows in `part_index` order, each with the members `part_index`, `spec_id`, `identity`, `entity_groups`, `variable_text`, `content_version`, `artifact_digest`, `operations`, and `assumptions`. A share made on the website also stores `entry`, the part's own dataset_resubmit identity entry as Search gave it, which the replay posts in place of one built from `identity`; a part imported from the old table, or stored before shares kept it, has none. A live search share's parts have null `content_version` and `artifact_digest` and replay their definitions. A snapshot made before the website stored `artifact_digest` has a null digest and keeps its `content_version`.

The stored copy of a canvas, card, or conversation share is its `share.data`, a pruned saved conversation (`pruneForShare` in `src/lib/chat/sharePrune.ts`), with `sessionId` set to null and `componentRefs` to `[]`, as every share read does. It keeps the layout, the user's text cards, the titles, notes and views by card id, the theme, pins and removals, and, for a conversation share, the messages.

## Slots

The data cards on a canvas are the cards `canvasWidgetsOf` (`src/lib/chat/canvas.ts`) shows, other than text cards, in that order: the stored `widgets` the canvas displays, in stored order. A card share holds one. A data card has a component reference when its `ref` names a component revision as `cmp_` plus up to 64 letters, digits, `_` or `-`, with a whole revision of 1 or more. Its slot's `frame` is the card's `frame` when that names a `spec_` or `ops_` frame with a non-empty content version, and `null` otherwise. `slotCanvas` in `src/lib/chat/sharePayload.ts` places the cards of every canvas, card, and conversation share the website makes in dfo-apis. The export keeps a stored conversation share's cards as stored, with no slots, while a conversation share the website makes is slotted as a snapshot canvas is, its messages and activity kept in the payload.

Each such card becomes one slot. In the payload's `widgets` the card is held: it keeps `kind`, `id`, `turn`, and for a chart `chartType` and `horizontal`, and gains `slot`, the index of its slot in `slots`. Its numbers, title, source and description come from the slot's component revision. Two cards drawing the same revision get a slot each.

The import slotted every such card. A new snapshot the website makes slots its first 24, the most a dfo-apis create takes, and keeps the rest as stored. A snapshot's data card without a component reference, which includes every card stored before cards carried a `ref`, stays in `widgets` as stored, with the numbers it showed inline, and has no slot. Widgets the canvas does not show, such as removed cards and older turns' unpinned cards, stay in `widgets` with no slot, so the payload shows the same cards as the stored copy. In a snapshot they stay as stored. In a live share every data card is held, shown or not, because live share pages show none of the numbers stored with the share.

## Reconcile owners during the v2 transition

For shares created after the switch to API storage, the website keeps the current owner in `share_token`. Before enabling edits of mapped pages, write those owners to a new object of a private bucket, as an execution of the Library share check Job: `--args=dist/collect-identity-references.cjs,--share-owners,--out,gs://<bucket>/website-identity-references/<name>.json`. The Job's account may create objects under that prefix of the Datasets working bucket. Locally, `node db/collect-identity-references.ts --share-owners --out OUTPUT.json` writes a file. The command writes share ids and owner subjects, and never selects write tokens.

Give the same address to the API's maintenance Job: `--args=admin,map-components,--drain,--owner-export,gs://<bucket>/website-identity-references/<name>.json`. Check a signed-in test owner's page and confirm a second account cannot edit it. Repeat for new shares during coexistence and once more after stopping legacy writes. The mapper leaves pages already managed by v2 alone. Keep the export out of logs and source control and dispose of it after reconciliation.

## Erase the old table

The old `share` and `share_ref` rows keep the title and content of a share after it is taken down in dfo-apis. No page reads them. Erasing them cannot be undone, and no deployment does it.

1. List them, as an execution of the Library share check Job: `--args=dist/erase-old-shares.cjs,--out,gs://<bucket>/website-identity-references/<name>.json`. The object holds each share's id and creation date, and an id opens its share, so delete the object at the end.
1. Check that dfo-apis holds each one: its maintenance Job with `--args=admin,check-old-shares,gs://<bucket>/website-identity-references/<name>.json`. It passes when it exits 0, with `missing` 0 and `different` 0. A share taken down there counts as copied.
1. Erase them: `--args=dist/erase-old-shares.cjs,--erase,<checked>`, with the `checked` value of the `old_shares_checked` line. The run keeps every row unless the table holds exactly the shares that were checked. When an account was deleted in between, start again at step 1.

`shares` on the `old_shares_erased` line equals `shares` on the other two lines. Backups of the database keep the rows until they expire.
