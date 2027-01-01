# DFO website

The Next.js application behind [developmentfinance.org](https://developmentfinance.org): the data search, the Studio (a chat and canvas workspace for building charts and tables), reference pages, and user accounts. It also acts as the proxy that carries all outside traffic, including MCP, to the platform APIs.

It is part of the [Development Finance Observatory](https://github.com/DevelopmentFinanceObservatory), an initiative of [ONE Data](https://data.one.org) built on [Google Data Commons](https://datacommons.org).

This repository is under active development. Interfaces, schemas, and data may change without notice.

## What's inside

- `src/` holds the application: the App Router pages and API routes in `src/app`, atomic components in `src/components`, and the proxy, search, Studio, auth and feedback code in `src/lib`.
- `db/` holds the Drizzle schema, the forward-only migrations and the runner that applies them.
- `prototypes/` holds a separate static app of data prototypes, published at `/prototypes` by its own workflow. It lives on the `prototypes` branch, which takes every push to `dev`; see `prototypes/README.md` there.
- `deploy/` holds the Dockerfile and the deploy notes.
- `.github/workflows/` holds CI and the deploy workflows.
- `docs/` holds the maintainer and endpoint documentation.
- `motion-kit/` turns the site's pages into modules for demo films.

The site talks to three neighbouring repositories: [`apis`](https://github.com/DevelopmentFinanceObservatory/apis) for search, datasets and graph queries, [`ai`](https://github.com/DevelopmentFinanceObservatory/ai) for the Studio agent and MCP servers, and [`infra`](https://github.com/DevelopmentFinanceObservatory/infra) for the Cloud Run services that run it. The org profile has the [full repository map](https://github.com/DevelopmentFinanceObservatory).

## Getting started

You need Node 22.18 or newer and pnpm. `just doctor` checks both.

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

What runs depends on which back ends you can reach. Only the dev apis proxy needs access to ONE's Google Cloud project:

- The static pages, `pnpm lint` and `pnpm typecheck` run with no configuration.
- The data search and graph pages call the DFO apis service at `SEARCH_API_BASE`. `.env.example` points it at a proxy to the dev deployment, which ONE maintainers run (`docs/development.md`, "Reach the dev APIs"). Without that access, point it at your own `apis` instance.
- The Studio needs an `ai` harness at `STUDIO_API_BASE` (default `http://localhost:8080`) and a `STUDIO_TOKEN`, which ONE issues for its own deployments. Run the `ai` repository locally to use it.
- Accounts and saved conversations need local Postgres (`just db-up && just db-migrate`, with Docker or a Postgres 18 you already run) and your own OAuth client credentials for at least one sign-in provider.
- `pnpm test` needs the local Postgres but nothing from the cloud.

Without `DATABASE_URL`, the dev server logs a warning and keeps serving the pages that do not use the database. `.env.example` explains every setting, and `just --list` every command.

## Documentation

- [`docs/development.md`](docs/development.md): running locally, the database, code conventions, branches, releases and the deployed services.
- [`docs/feedback.md`](docs/feedback.md): the feedback endpoint (`POST /api/feedback`), its sinks and the local development loop.
- [`docs/analytics.md`](docs/analytics.md): usage events, Sentry and the Studio prompt allowance.
- [`docs/design/api-keys.md`](docs/design/api-keys.md): how API keys and limits work, and why.
- [`docs/share-export.md`](docs/share-export.md): what an old share contains, and the erasure of the old table.
- [`deploy/README.md`](deploy/README.md): deployment, migrations, the Cloud Run Jobs, GitHub variables, and the runtime settings.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT. See [LICENSE](LICENSE).
