# Feedback

`POST /api/feedback` takes a submission and sends it to up to three places, each used only when it is configured: the website database, a Slack channel, and email. With none configured it answers 503, so that a form connected too early fails loudly and drops no submission in silence.

```
POST /api/feedback
Content-Type: application/json

{
  "message": "required, 1 to 5000 characters",
  "email":   "optional, contact address of the submitter",
  "page":    "optional, path or name of the page the form was on",
  "website": "honeypot: include the field in the form, keep it empty and hidden"
}
```

The answer is `{ "ok": true, "message": "…" }`, or `{ "ok": false, "message": "…" }` with 400, 500, or 503. A filled honeypot gets a fake 200, so that bots learn nothing. A place that fails is logged, and only a failure of all of them is a 500.

| Place    | Settings                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Database | None of its own. On wherever the site has a database                                                                       |
| Slack    | `FEEDBACK_SLACK_WEBHOOK_URL`, from Secret Manager when deployed. Its placeholder `disabled`, or anything but a URL, is off |
| Email    | `FEEDBACK_FROM`, `FEEDBACK_TO`, and the mail transport in `.env.example`                                                   |

- Amazon SES sends only as `studio@developmentfinance.org`, so `FEEDBACK_FROM` uses that address in the same case. A display name is fine.
- To change the Slack webhook after a leak or for another channel, add a version to its secret and redeploy (the website stack's README in `infra`).
- To try the Slack path locally, point `FEEDBACK_SLACK_WEBHOOK_URL` at a local HTTP server.

```bash
curl -s -X POST localhost:3000/api/feedback \
  -H 'Content-Type: application/json' \
  -d '{"message":"hello from local","page":"/data"}'
```
