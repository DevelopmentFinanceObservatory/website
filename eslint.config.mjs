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
  // The modules that read dfo-apis' /v2, /v and /internal routes, and any added beside them. The
  // ignored ones read the site's own /api routes, dfo-apis' v1 routes, or storage.
  {
    files: [
      "src/lib/{auth,components,proxy,search,sources}/**/*.ts",
      "src/lib/apisAuth.ts",
      "src/lib/studio/liveBackend.ts",
    ],
    ignores: [
      "**/test/**",
      "src/lib/proxy/datasetReads.ts",
      "src/lib/search/catalogueLoader.ts",
      "src/lib/search/operationPoll.ts",
      "src/lib/search/registerDefinitions.ts",
      "src/lib/search/searchClient.ts",
      "src/lib/search/storedFile.ts",
    ],
    plugins: { dfo: dfoPlugin },
    languageOptions: { parserOptions: { projectService: true } },
    rules: { "dfo/apis-call": "error" },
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
