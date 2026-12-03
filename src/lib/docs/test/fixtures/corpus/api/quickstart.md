---
id: dfo-apis/quickstart
title: Quickstart
description: Resolve a question and fetch its dataset in three calls.
source_repo: DevelopmentFinanceObservatory/apis
source_path: docs/quickstart.md
---

```python title="quickstart.py"
import httpx

response = httpx.get("https://developmentfinance.org/api/v1/datasets")
print(response.status_code)
```

Read [Get data](../get-started/get-data.md) for the routes that need no code.
