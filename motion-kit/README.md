# motion-kit

motion-kit turns the site into static HTML and CSS that a Claude Motion film can hold, so a demo shows the real interface. It renders the Studio from the app's components, and captures any other page from the running site. A Motion film is a 1920×1080 stage that builds its DOM from text modules, with no React, no `<script>`, and no external URL.

The `dfo-motion-demo` skill of the `dfo-dev` plugin takes a film from a question to Motion. This page is its reference for the fields, cues, and files.

## Command

```sh
pnpm motion-kit motion-kit/demos/kenya-debt-health.json [--out some/dir]
pnpm dev --port 3100   # a page capture reads the running site
pnpm motion-kit capture motion-kit/pages/kenya-debt-search.json --base http://localhost:3100 [--out some/dir]
```

Both need Google Chrome, or a Chromium named in `CHROMIUM_PATH`. Output goes to `motion-kit/dist/<spec name>/`. Each run replaces that directory, and refuses one that has files but no `manifest.json`.

## The demo spec

`motion-kit/spec.ts` has the types, which reuse the app's. `motion-kit/demos/kenya-debt-health.json` is the worked example.

| Field      | Meaning                                                                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`    | The conversation title in the tools row.                                                                                                                  |
| `question` | The prompt the film types into the chat input.                                                                                                            |
| `messages` | The transcript, as `ChatMessage` values. A bot message needs text, follow-ups, chips, or a plan. Its `plan` is the one the user approved for that answer. |
| `plan`     | Optional. The plan awaiting approval, a `PlanState`. The approve bar shows when it is `live`.                                                             |
| `activity` | Optional. The Activity tab's turns.                                                                                                                       |
| `cards`    | Each card's `widget` and its `slot`: `col` and `row` in grid cells from 0, and optional `w` and `h` from 1.                                               |
| `viewport` | Optional. CSS px, 1280×800 when absent. At least 660 wide, since the Studio's phone layout is not rendered.                                               |

- Card ids are letters, digits, `_`, or `-`, since they name hooks.
- Give a chart card the `h` that the Studio settles on (24×21 for the Kenya chart). The renderer cannot measure the card, so a chart can grow past a slot that is too low.
- Every card belongs to the turn of the last bot message, so each bot message of that turn lists the cards as chips.
- The fragment has both states of the plan: the card and its bar in the chat foot, and the pill under the answer. The manifest's `states` names the hooks of each, and a film hides the other's.

## The cue sheet

Camera keys and cues are in `<spec name>.cues.json` beside the spec. Times are seconds. The generator checks every hook, state, and field, and lists all problems. A spec without a cue sheet renders without one.

A camera key is `{ "t": 5.4, "hook": "msg-1", "z": 1.7, "hold": 3 }`. At `t` the view centres on the hook, or on `cx` and `cy` in stage px, at zoom `z`, and stays for `hold` seconds. `drift: [dx, dy, dz]` moves the resting view per second. `from` starts the move to this key at that time. Each `t` comes after the one before.

A cue has a `kind`, an `at`, and a hook `v`, with an optional CSS selector `sel` inside it:

| Kind      | Does                                                                                                | Fields (default)              |
| --------- | --------------------------------------------------------------------------------------------------- | ----------------------------- |
| `show`    | Shows the element, which is out of the layout before. With `dur` over 0 it fades and rises `dy` px. | `dur` (0.4), `dy` (10)        |
| `pop`     | Shows it with a scale-up. For the film's overlays. Product cards use `animate`.                     | `dur` (0.45)                  |
| `stream`  | Shows its text word by word.                                                                        | `wps` (9)                     |
| `draw`    | Draws a chart series along its length. `points` names the series' dots, shown at the end.           | `dur` (1.6), `points`         |
| `type`    | Types `text` into a field, and empties it at `clearAt`.                                             | `text`, `cps` (24), `clearAt` |
| `press`   | Presses a button.                                                                                   |                               |
| `remove`  | Takes the element out at once, as the app unmounts it.                                              |                               |
| `hide`    | Fades the element and folds its height. For the film's overlays.                                    | `dur` (0.4)                   |
| `tab`     | Switches the chat panel from the view `from` to the view `v`.                                       | `from`                        |
| `animate` | Plays the app's own animations on `v`, or every one with the keyframes `name`, but not both.        | `name`                        |
| `state`   | Sets the attributes of the manifest state `to`, such as the prompt's placeholder after approval.    | `to`                          |

A page capture refuses `animate`, `state`, and `tab`. A cue or key that belongs to one captured state names it in `in` (`"in": "results"`). One without `in` plays in every state.

### Hooks

The manifest's `hooks` lists every `data-v` name in the fragment:

| Hook                                 | Element                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `chat`, `canvas`                     | The chat panel, and the whiteboard's scrolling box                                          |
| `view-chat`, `view-activity`         | The panel's two views. The visible one has the class in the manifest's `classes.viewActive` |
| `msg-<i>`                            | Message `i` of `messages`                                                                   |
| `prompt`, `send`                     | The chat input and its send button                                                          |
| `plan`, `plan-bar`, `plan-approve`   | The plan awaiting approval, its bar, and the Approve button                                 |
| `plan-pill`                          | The approved plan's pill under its answer                                                   |
| `activity-<i>`, `activity-<i>-<j>`   | Turn `i` of `activity`, and its `j`th step line. Finished steps are folded and have none    |
| `card-<id>`                          | A card's slot                                                                               |
| `series-<id>-<i>`, `points-<id>-<i>` | Series `i` of a chart card, and the dots of values with a gap on both sides                 |

## Page capture

`motion-kit/pages/` has two examples. The fields of a page spec are:

| Field      | Meaning                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | Letters, digits, `_`, or `-`.                                                                                                                   |
| `path`     | The route and its query, such as `/data?q=External+debt+of+Kenya`.                                                                              |
| `viewport` | Optional. CSS px, 1280×800 when absent.                                                                                                         |
| `hooks`    | Optional. `{ "v": "prompt", "selector": "textarea" }` names the one element that a plain CSS selector finds. It may be absent from some states. |
| `steps`    | Optional. What the browser does, in order. Without a `capture` step the page is captured once at the end, as `page`.                            |

| Step                               | Does                                                                |
| ---------------------------------- | ------------------------------------------------------------------- |
| `{ type: "click", selector }`      | Clicks the element. `hover` and `focus` take the same shape.        |
| `{ type: "type", selector, text }` | Types the text, key by key.                                         |
| `{ type: "press", key }`           | Presses a key, such as `Enter`.                                     |
| `{ type: "wait", selector?, ms? }` | Waits for the element to show, then for `ms`. Needs one of the two. |
| `{ type: "scroll", selector?, y }` | Scrolls the element, or the window, to `y` px.                      |
| `{ type: "capture", state }`       | Snapshots the page under a name that is used once.                  |

Step selectors are Playwright selectors and must find one element. Put a `wait` before a capture that needs data, since a search answer can take two minutes. A step waits for its element for up to three.

What a capture changes:

- The page is frozen at rest. Canvases become images, frames and media become empty boxes, and links point at `#`.
- Elements with a shadow root are dropped, so a third-party widget that renders into one does not show.
- A film shows a hover or a focus ring by setting `data-mk-hover`, `data-mk-focus`, `data-mk-focus-visible`, `data-mk-focus-within`, or `data-mk-active`.
- One stylesheet serves every state, so a rule that a later route loads can also match an earlier state.
- The manifest's `dropped` lists everything removed that a viewer could have seen.

## Outputs

| File                          | Contents                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio.html`, `<state>.html` | The Studio's fragment, or one for each captured state, inside `<div class="dfo-ui">`                                                                             |
| `dfo-ui.css`                  | The styles, scoped under `.dfo-ui`. Split into `dfo-ui-1.css`, `dfo-ui-2.css`, and so on past 200 KiB                                                            |
| `manifest.json`               | The viewport and the hooks. For the Studio also the states, the slots, each series' length, and the app's motion. For a page also each hook's box in every state |
| `cues.json`                   | The cue sheet, when there is one                                                                                                                                 |
| `shared.js`                   | The runtime, which Motion runs once before any scene                                                                                                             |
| `store/modules/<file>.json`   | Each file above as a Motion store document, ready to send                                                                                                        |
| `preview.html`                | The film played in a browser. Not a module                                                                                                                       |

The film's stylesheet has no `@font-face`, so the film loads Outfit and DM Mono itself. It has no motion either. The manifest keeps the app's own, read in Chrome, as `animations`, `keyframes`, and `transitions`, and `animate` cues play it.

Open `preview.html` from disk to play and scrub the film. `?t=9.5` opens it at a time, and `?state=typed` at a captured state. It stands in for Motion's stage, so check the published film in Motion before you share it.

## After a UI change

Run the command again, check the preview, and run `pnpm test`. The fragment, the styles, and the charts follow the app without an edit here. Edit `render.tsx` when:

- `Studio.tsx` or `Whiteboard.tsx` change their own markup, since `render.tsx` rebuilds it (they fill themselves from effects)
- `ChatPanel` or a card component takes new props, or `useChat` returns new fields
- a component starts to show a state that it sets only in an effect

The fragment differs from the live Studio in a few ways. The transcript opens at its top, activity times are UTC, and the answer's text is there while the plan waits, so a film hides it until its `stream` cue. A chart's plot is a few px less tall, and its text a fraction of a px wider.
