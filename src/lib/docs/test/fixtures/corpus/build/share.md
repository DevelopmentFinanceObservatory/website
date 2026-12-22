---
id: hub/build/share
title: Share live data or a snapshot
description: Share a card or canvas as a link that stays current or one that holds its data.
---

## Live or snapshot

A live link reads the data each time it opens. A snapshot keeps the figures it had when shared.

:::tabs

::tab{label="Live data"}

1. Open the share dialog.
1. Choose **Live Data**.

The link resets at 00:00 UTC each day.

::tab{label="Snapshot"}

1. Open the share dialog.
1. Choose **Snapshot**.

```json title="share.json"
{ "kind": "snapshot" }
```

:::

To put the chart on another site, [embed it](embed.md).
