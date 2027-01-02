import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import { dfoPlugin } from "./scripts/eslint/apisCall.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Not a default of eslint-config-next: pnpm run build:migrate bundles the
    // migrate entrypoint here, and linting a 10mb generated bundle reports
    // thousands of problems in vendored code.
    "dist/**",
    // The prototypes app's generated files. Its source stays linted.
    "prototypes/next-env.d.ts",
    "prototypes/.next/**",
    "prototypes/out/**",
    "prototypes/dist/**",
    "prototypes/node_modules/**",
  ]),
  // Every module receives dfo-apis' replies through apisCall (src/lib/apis/call.ts), so a test run
  // checks them. Each module ignored here makes no call to /v2, /v or /internal.
  {
    files: ["{src,db,scripts}/**/*.{ts,tsx}"],
    ignores: [
      "**/test/**",
      // The seam itself.
      "src/lib/apis/call.ts",
      // dfo-apis' v1 routes, health and OpenAPI document.
      "db/share-migrate.ts",
      "scripts/backfill-card-refs.ts",
      "scripts/share-migration-round-trip.ts",
      "src/lib/chat/apisShares.ts",
      "src/lib/docs/reference/served.ts",
      "src/lib/search/catalogueLoader.ts",
      "src/lib/search/operationPoll.ts",
      "src/lib/search/searchClient.ts",
      // The site's own /api routes and pages.
      "src/components/organisms/ApiKeys/accountApi.ts",
      "src/components/organisms/DocsShell/DocsPageActions.tsx",
      "src/components/organisms/DocsShell/DocsSearchBox.tsx",
      "src/components/organisms/GraphExplorer/useGraphSearch.ts",
      "src/hooks/useEmbedFallback.ts",
      "src/hooks/useLibraryEnabled.ts",
      "src/lib/chat/historyClient.ts",
      "src/lib/graphExplorer/load.ts",
      "src/lib/library/client.ts",
      "src/lib/studio/cardDownload.ts",
      "src/lib/studio/dataAvailability.ts",
      "src/lib/studio/liveCards.ts",
      "src/lib/studio/shareDialog.ts",
      // Storage, the metadata server and other services.
      "db/identity-references.ts",
      "src/app/api/monitoring/route.ts",
      "src/lib/docs/source/bucket.ts",
      "src/lib/events/posthog.ts",
      "src/lib/feedback/slack.ts",
      "src/lib/googleIdToken.ts",
      "src/lib/proxy/datasetReads.ts",
      "src/lib/tokens/issue.ts",
    ],
    plugins: { dfo: dfoPlugin },
    languageOptions: { parserOptions: { projectService: true } },
    rules: { "dfo/apis-call": "error" },
  },
  // A connection of pg's own would give errors that quote stored values.
  {
    files: ["{src,db,scripts}/**/*.{ts,tsx}"],
    ignores: [
      "**/test/**",
      "db/client.ts",
      // The next block refuses every client in these.
      "db/event-export.ts",
      "db/account-export.ts",
      "db/example-export.ts",
      "db/export-events.ts",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "pg",
              allowTypeImports: true,
              message: "Use the Client or Pool of db/client.ts, whose errors hold no values.",
            },
          ],
        },
      ],
    },
  },
  // The export Job reaches Postgres and BigQuery only through db/bounded.ts,
  // whose clients bound every call in time. It imports the Cloud SQL
  // connector's setup from db/connection.ts and none of its pool builders,
  // and imports no module at run time, where these rules cannot follow it.
  {
    files: [
      "db/event-export.ts",
      "db/account-export.ts",
      "db/example-export.ts",
      "db/export-events.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["pg", "pg/**", "pg-*", "@google-cloud/*"] },
            {
              group: ["**/connection", "**/connection.*"],
              importNames: ["buildRuntimePool", "buildCounterPool", "buildMigratorPool"],
            },
          ].map((pattern) => ({ ...pattern, message: "Use the bounded clients in db/bounded.ts." })),
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "Import statically, so no-restricted-imports checks the module.",
        },
      ],
    },
  },
]);

export default eslintConfig;
