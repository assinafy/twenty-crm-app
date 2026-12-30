# Developer and operator guide

How to build, test, release and reason about Assinafy for Twenty. The product documentation for workspace admins and members is README.md; the rules every change follows are in Contributing rules.

The [Assinafy API integration reference](docs/ASSINAFY_API.md) documents every app function and SDK method, their request and response payloads, signing examples, OAuth exchange and refresh, and error behavior. The [complete document flow](README.md#fluxo-completo-do-documento) is the member-facing starting point.

## Prerequisites

- Node.js 26 LTS (`.nvmrc` pins 26.15.1). Node.js 24.5 and later in the 24 LTS line remain supported. Node types follow 26; avoid runtime APIs unavailable on Node.js 24.
- Corepack, which provides Yarn 4.18.1 from the `packageManager` field: `corepack enable`.
- Docker, for the local Twenty servers.
- For the optional live suite: an Assinafy sandbox API key.
- For OAuth testing: an Assinafy OAuth application (see README.md → Configuração → OAuth). Assinafy accepts only `https://` redirect URIs, so testing OAuth against a local server needs an https tunnel in front of it; the API key path needs nothing extra.

## Install

```bash
corepack enable
yarn install --immutable
```

## Contributing rules

The source lives in https://github.com/assinafy/twenty-crm-app and is published to npm as `@assinafy/twenty-app` by `.github/workflows/publish.yml` when a version tag is pushed (see Publishing). Read README.md, this guide and the relevant source and tests before changing behavior; the code is the source of truth. Tagging, publishing, and syncing to or uninstalling from a production workspace are maintainer release steps.

### Toolchain and code layout

- Node.js 26 LTS for development and CI, with Node.js 24 LTS compatibility; Yarn 4.18 through Corepack (`yarn install --immutable`), TypeScript in strict mode, `twenty`, `twenty-sdk`, `twenty-client-sdk` and `twenty-ui` 2.74.0, `@assinafy/sdk` 4.8.0, vitest and oxlint. Do not add a dependency for what a few lines or an installed package already do.
- Never import the generated `CoreSchema` types: declare the shapes a query needs (shared ones in `src/types/`) and assign the query result to them (`const { people }: { people?: RecordConnection<…> | null } = await core.query(…)`), never cast it, so the code typechecks against both the fresh-install stub and the generated client.
- One export per file: one entity (`define*` default export), function, component, class or type. Constants files in `src/constants/` group related constants. Keep the folder responsibilities and file suffixes of Architecture → Folders (`*.object.ts`, `*.logic-function.ts`, `*.handler.ts`, `*.service.ts`, `*.util.ts`, `*.front-component.tsx`, …), and import through the `src/` path alias.
- Reuse what exists: the strict parsers and readers in `src/utils/`, `validateSigners` (shared by the front end and the server), `toAppError`, `toAppResult`, `AppFailure`, the credential resolvers in `src/assinafy-client/` and the record mappers in `src/data/`. Check every caller before changing a shared function.
- Universal identifiers are UUID v4 values in `src/constants/universal-identifiers.ts`. Never change or reuse one; scaffold new entities with `yarn twenty app add` or generate a fresh UUID v4.
- Front components are rendering shells. Flow logic, validation and message selection go in pure modules under `src/front-components/utils/`, where they are unit-tested.
- Logic functions return stable error codes, and the front end maps them to pt-BR messages in `src/front-components/utils/get-error-message.util.ts`. Add the code and its message there whenever a handler can produce or store a new one. Codes stored only in `lastError` (never returned by a route) get their message in `src/front-components/utils/get-status-hints.util.ts` instead.
- User-facing text is Brazilian Portuguese source text (see User interface language); identifiers, API values, error codes, comments and log lines stay in English.

TypeScript is pinned to 6.0.3: Twenty 2.74 builds with the classic compiler API, which TypeScript 7 no longer exposes. Upgrade this pin when the Twenty CLI supports the new compiler. Keep the four Twenty packages on the same release. Twenty 2.72.0 is the minimum server version. The SDK requests `logoUrl` when listing connections. The application role uses `recordsPermissions` to read people, companies, opportunities and attachments. Only Assinafy document rows allow creation, updates and soft deletion. The role cannot permanently delete records.

### Tests

- Unit tests (`*.test.ts`) live in `__tests__` folders next to the code. Integration suites (`*.integration-test.ts`, Twenty test server) live in `src/__tests__/integration/`, the live suite (`*.live-test.ts`, Assinafy sandbox) in `src/__tests__/live/` and the end-to-end suite (`*.e2e-test.ts`, the app installed on the Twenty test server with the Assinafy simulator) in `src/__tests__/e2e/`.
- Every behavior change comes with regression coverage. `yarn test:coverage` must keep 100% functions, 95% lines and statements and 90% branches; never skip a test or lower a threshold to make a run pass.
- Integration tests run only against the test instance on port 2021, never against the development server on 2020 or any other workspace.

### Logging and privacy

- No `console.log`; oxlint allows only `console.warn` and `console.error`. Log an operation name, an error code and an error name. Never log tokens, API keys, client secrets, signing links, Assinafy response bodies, error messages that may echo them, or signer contact data. The unit-test setup fails any test that logs a fixture credential.
- Real email addresses, credentials and tokens belong only in the process environment or the git-ignored `.env`. Tests, examples, fixtures, screenshots and repository metadata use `@example.invalid` addresses; `yarn check:emails` enforces it.
- Any Twenty instance is valid; never assume Twenty Cloud. Never commit workspace URLs, tokens or API keys.

### Assinafy integration

- Follow the API reference at https://api.assinafy.com.br/v1/docs (including its OAuth integration guide) and use the installed `@assinafy/sdk`; its source is https://github.com/assinafy/typescript-sdk.
- Use production Assinafy endpoints only (`ASSINAFY_API_BASE_URL`, `ASSINAFY_AUTHORIZATION_ENDPOINT` and `ASSINAFY_TOKEN_ENDPOINT` in `src/constants/assinafy.ts`). Only tests may pass another base URL to `createAssinafyClientFactory`. The live suite runs against the sandbox and stays fail-closed for any other host.
- Both connection providers request `documents:read documents:write templates:read templates:write account:read webhooks:write offline_access` with PKCE and form-encoded token requests, and declare no `revokeEndpoint`: the disconnect and uninstall hooks request access-token revocation when Twenty supplies the OAuth client credentials. Full authorization removal also requires revocation in Assinafy Connected apps. `ASSINAFY_CLIENT_ID` and `ASSINAFY_CLIENT_SECRET` stay optional so API-key workspaces keep working.
- Credentials (details in Architecture → Credential resolution): interactive calls use the member's personal connection, then shared connections, then the API key; background work (cron, workflow, health check) uses the API key and shared connections only. A send uses only the first interactive candidate. If Twenty cannot list connections, fail with `PROVIDER_UNAVAILABLE`, never fall back to the API key. A mutating handler never switches credentials after its first Assinafy call.
- Money paths: always estimate before sending, show the estimate and require the member's confirmation. Re-estimate immediately before the billable call and compare credits in cents and documents exactly (`assertEstimateUnchanged`). Workflows compare against `maxCredits` (0 means plan documents only). Twenty re-runs a failed workflow step with `retryCount` 0, so the workflow action relies on its deadline check before the billable call and on `findPreviousAttempt`, not on the retry count. Every send, from a member or a workflow, refuses to start its billable call when the call could outlive the function timeout.
- Never retry a billable call (`envelopes.create`, `assignments.create`, `documents.createFromTemplate`, `assignments.resendNotification`), automatically or by falling through to another credential. Map its failures with `toAppError(error, 'billable')`: network errors, timeouts, 5xx, 408 and 409 are `UNCERTAIN` except for a 409 `CreditCeilingExceeded` (`COST_CHANGED`), and the record is kept for reconciliation. Claim the `SENDING` record (unique `requestId`) before the billable call, and never report a confirmed send as failed because a later Twenty write failed.
- Never delete an Assinafy document that may have been assigned: discard and purge only uploads that Assinafy still reports as unsent drafts (or unassigned uploads whose processing failed) of the same Assinafy workspace and that no record references, except a record whose send definitively ended unsent (`FAILED`).
- Member routes are `POST`, require a signed-in member, parse input strictly and always answer HTTP 200 with the `{ ok, ... }` envelope from `toAppResult`; they never answer 401.
- Pass Assinafy messages through `sanitizeProviderMessage` before they reach the UI. Never store signing links or CPF/CNPJ numbers in Twenty.
- Follow the token policy (Architecture → Token policy): member-visible reads, record reservations and final-row permission checks use `userCore`; protected-field claims, status and sync writes, signed-file uploads, the cron and workflows run as the application. Every `assinafyDocument` field except `name` stays application-writable only: `isUIEditable: false` and `disabledFieldPermissionActions: ['canUpdateFieldValue']` block member and API-key updates while preserving the owning application's writes.
- Statuses are polled; webhooks are an opt-in accelerator, never the only path (see Architecture → Webhooks). The webhook route is the app's only public route: it authenticates every delivery before any read, and a delivery only triggers a re-read of its document. Never trust or store webhook payload content, and never touch endpoints outside the app's own route.

### Documentation

- SETUP.md, identifiers, code comments and log lines are in English. README.md, CHANGELOG.md and SECURITY.md are in Brazilian Portuguese; exact interface labels and configuration values keep their original text.
- README.md is the Twenty marketplace About page and the npm README: plain markdown only, with no images, raw HTML or badges.
- Keep README.md, SETUP.md, SECURITY.md and CHANGELOG.md accurate to the code whenever behavior changes. Release notes, changelog entries and commit messages describe the change itself.
- Keep local agent instructions (`AGENTS.md` and `CLAUDE.md`) git-ignored. Engineering rules belong in this guide; SDK payload contracts belong in `docs/ASSINAFY_API.md`. Do not put review narratives, comparisons, tool attribution or work logs in documentation, release notes or commit messages.

### Before opening a pull request

```bash
yarn lint
yarn check:emails
yarn test:coverage
yarn twenty app apply        # regenerates the typed client
yarn typecheck
yarn build
yarn verify              # lint, emails, coverage, typecheck and build in one run
yarn test:integration    # test instance on port 2021 only
yarn test:live           # optional, Assinafy sandbox, needs .env
yarn test:e2e            # optional, test instance on port 2021 plus the simulator, needs .env
# yarn test:production   # explicit production opt-in; see Isolated production contract tests
```

Report a suite that could not run (no Docker, no test instance, no sandbox credentials) separately from a failing assertion.

## Local Twenty servers

```bash
yarn twenty local start          # development server on http://localhost:2020
yarn twenty local start --test   # isolated test server on http://localhost:2021
yarn twenty local status
yarn twenty local stop [--test]
```

Use 2020 for manual work and 2021 for integration tests only. `local start` picks the image version from `engines.twenty` unless you pass one.

Register the development server as a remote once with `yarn twenty auth login --url http://localhost:2020 --name dev --use`. Signing in interactively gives the remote a user token, which `yarn twenty app exec` needs: Twenty refuses to execute logic functions for API-key remotes.

## Sync the app

```bash
yarn twenty app apply
```

`apply` shows the metadata plan, applies it to the default remote and regenerates the typed API client in `node_modules/twenty-client-sdk` from the synced schema. `yarn typecheck` also passes on a fresh install, where `twenty-client-sdk` ships an untyped stub: `src/data/` never imports the generated `CoreSchema` types, declares the result, filter and order-by shapes it uses (`src/types/record-connection.ts`, `src/types/assinafy-document-filter.ts`, …) and assigns each query result to such a type instead of casting it. After `apply`, the generated client checks every query, its arguments and its result against the synced schema, so run `yarn twenty app apply` before `yarn typecheck` for the full check. `yarn twenty app plan` previews the changes without applying them.

Use `apply` for every sync. Do not leave `yarn twenty app dev` (watch mode) running while you or a tool runs other syncs, and never run two of these at the same time: `apply`, `yarn test:integration`, `yarn test:e2e`, `yarn test:production` and `yarn twenty app generate-client` rewrite the generated client, and `apply` and `yarn build` both rewrite `.twenty/cli/snapshots/` (`yarn build` also typechecks against the generated client).

### Changing the schema

1. Add or change the field in `src/objects/assinafy-document.object.ts` (new identifiers go in `src/constants/universal-identifiers.ts`; `yarn twenty app add` scaffolds entities with valid UUID v4 identifiers).
2. Run `yarn twenty app apply` so the server and the generated client know the field.
3. Only then read or write the field in queries, selections and mappers (`src/data/`).

If the generated client gets out of step with the source (for example after a failed sync), restore the pre-generated default client and sync again:

```bash
rm -rf node_modules/twenty-client-sdk && yarn install
yarn twenty app apply
```

## Scripts

| Command | What it does |
| --- | --- |
| `yarn lint` | oxlint with `--deny-warnings` over the repository. |
| `yarn lint:fix` | oxlint with automatic fixes. |
| `yarn typecheck` | `tsc --noEmit -p tsconfig.spec.json` (sources, tests and config files). Passes against the stub client of a fresh install; run it after `yarn twenty app apply` to also check queries against the generated client. |
| `yarn test` | Unit tests (`src/**/__tests__/**/*.test.ts`). No server or network needed. |
| `yarn test:watch` | Unit tests in watch mode. |
| `yarn test:coverage` | Unit tests with V8 coverage. Fails below 100% functions, 95% lines and statements, 90% branches, over `src/assinafy-client`, `src/data`, `src/services`, `src/utils`, `src/logic-functions`, `src/front-components/utils` and the `build-*` helpers in `src/fields`, `src/page-layout-tabs`, `src/command-menu-items` and `src/timeline-activity-types`. |
| `yarn test:integration` | Integration tests (`src/**/*.integration-test.ts`) against a live Twenty server; see below. |
| `yarn test:live` | Opt-in suite (`src/**/*.live-test.ts`) against the Assinafy sandbox; see below. |
| `yarn test:e2e` | Opt-in end-to-end suite (`src/__tests__/e2e/**/*.e2e-test.ts`) inside the local Twenty test server, with Assinafy simulated on top of the sandbox; see below. |
| `yarn test:production` | Explicitly enabled contract lifecycle suite against production Assinafy and local Twenty on port 2021, using one temporary unsent PDF; see below. |
| `yarn check:emails` | Fails when a tracked file contains an email address outside reserved domains such as `example.invalid`. |
| `yarn build` | `twenty app build`: builds the app into `.twenty/cli/snapshots/` (emptied first) and typechecks it with `tsconfig.json`. It does not generate the API client; run `yarn twenty app apply` first. |
| `yarn verify` | `lint`, `check:emails`, `test:coverage`, `typecheck` and `build`, in that order. Run after `yarn twenty app apply` or `yarn test:integration`, which generate the typed client. |
| `yarn twenty <command>` | The Twenty CLI; `yarn twenty --help` lists its commands. |

### Unit tests

Tests live in `__tests__` folders next to the code they cover. The setup file `src/__tests__/setup/unit-test-setup.ts` captures console output and fails any test that logs one of the fake credentials or signing links used as fixtures. Mocks, stubbed environment variables and stubbed globals are restored after each test.

`src/front-components/__tests__/worker-safe-apis.test.ts` follows the import graph of every `*.front-component.tsx` (`src/…` and relative imports) and fails when any module it reaches, shared modules in `src/utils`, `src/data`, `src/constants` and `src/types` included, uses an API that Twenty's front-component worker lacks because it is not a secure context (`crypto.randomUUID`, `crypto.subtle`, the clipboard).

### Integration tests

```bash
yarn twenty local start --test
TWENTY_API_KEY=<seeded admin access token> yarn test:integration
```

The suites live in `src/__tests__/integration/`. `vitest.config.mts` targets `TWENTY_API_URL` (default `http://localhost:2021`) with `TWENTY_API_KEY` (required; the CLI no longer exports a seeded key). Calls made as a member need `TWENTY_USER_ACCESS_TOKEN`, a workspace member's access token. For local runs, use the seeded admin's access token of the local test container: Twenty publishes it as the `api-key` output of its `spawn-twenty-app-dev-test` action (`.github/actions/spawn-twenty-app-dev-test/action.yml` in `twentyhq/twenty`). When `TWENTY_API_KEY` is itself a member access token, as in CI, it also serves as the member token. Checks of calls made without a member (routes answer `FORBIDDEN`, the key cannot execute logic functions) use `TWENTY_WORKSPACE_API_KEY`, a workspace API key. When it is absent, setup creates a temporary key with the seeded member and a fully privileged API-key role, passes it only to test workers, and revokes it at teardown. It expires after one hour if cleanup fails. Permission checks are mandatory; missing credentials or a suitable role fail setup. Set `ASSINAFY_EGRESS=0` to skip the tests that make real HTTPS calls from Twenty's function runtime to Assinafy with an invalid key.

The global setup checks `/healthz`, passes the explicit `TWENTY_API_URL` and `TWENTY_API_KEY` environment to the local CLI, uninstalls any previous copy, syncs the app with `app apply`, and uninstalls it after the run. Tests run one file at a time. The suite refuses a `NODE_ENV` other than `test` (test mutations are disabled outside the runner), and any `TWENTY_API_URL` other than `http://localhost:2021` unless `TWENTY_INTEGRATION_ALLOW_REMOTE=1` is set; never point it at the development server or a production workspace.

### Live tests

```bash
cp .env.example .env   # fill in the sandbox values; .env is git-ignored
yarn test:live
```

The suite lives in `src/__tests__/live/` and calls `https://sandbox.assinafy.com.br/v1` only. Variables: `ASSINAFY_SANDBOX_API_KEY`, `ASSINAFY_SANDBOX_ACCOUNT_ID`, `ASSINAFY_LIVE_SIGNER_EMAIL` (an inbox you control that may receive sandbox invitations), and optionally `ASSINAFY_LIVE_TEMPLATE_ID` (a ready template with signer and optionally editor roles; several signer roles work when the sandbox accepts `@example.invalid` signers) and `ASSINAFY_LIVE_SIGNED_DOCUMENT_ID`. A missing required variable fails the run instead of skipping it. The template listing check skips with a printed reason when the sandbox lists no template, and otherwise asserts the payload keys `summarizeTemplate` reads. Each send computes its deadline right before the call, so sandbox latency never makes it `too_soon`. `afterAll` deletes the uploads a run left behind, within a 300 s hook timeout. Keep real addresses and keys only in `.env`.

### Isolated production contract tests

```bash
yarn twenty local start --test
ASSINAFY_PRODUCTION_TESTS=1 TWENTY_USER_ACCESS_TOKEN=<seeded admin access token> yarn test:production
```

Set `ASSINAFY_PRODUCTION_API_KEY` and `ASSINAFY_PRODUCTION_ACCOUNT_ID` in the ignored `.env` or process environment. Run only with authorization to create, modify and delete one temporary production document. The suite requires `ASSINAFY_PRODUCTION_TESTS=1`, fixes the provider host to `https://api.assinafy.com.br/v1` and refuses any Twenty target except `http://localhost:2021`, even when the integration remote override is set. It installs and uninstalls the local app using the integration harness; run it separately from builds, client generation and other installed-app suites.

The suite uploads one synthetic PDF without assigning signers. It checks production cost estimates for Email, WhatsApp, certificate and biometric verification with every supported notification channel. A named record is created through the member API, then seeded directly in the isolated test database to represent a completed signature. The installed contract route exercises absent terms, creation, editing, stale revisions, renewal, termination, sanitized storage and polling after signature completion. No signature invitation, resend or billable signing call is made. Webhook registration stays disabled. Teardown clears the local app's production credentials before uninstalling it and deletes only the same-account provider document while it remains unassigned. If cleanup cannot be confirmed, `.twenty/production-contract-cleanup/` retains a git-ignored manifest containing fixture identifiers and error codes, never credentials. Investigate that manifest before another run.

### End-to-end suite

```bash
yarn twenty local start --test
cp .env.example .env   # fill in the sandbox values; .env is git-ignored
TWENTY_USER_ACCESS_TOKEN=<seeded admin access token> yarn test:e2e
```

The suite exercises the app inside the real Twenty test server: it installs a build of the app, calls its routes exactly as the front components do (with the application token `frontComponent(id)` hands them), runs its logic functions, workflow action, health check and hooks, and connects OAuth accounts headlessly. Assinafy is replaced by the simulator in `src/__tests__/e2e/simulator/assinafy-simulator.mjs`: an auto-approving OAuth server plus a `/v1` proxy that swaps its own tokens (or a fake API key) for the sandbox API key and forwards to `https://sandbox.assinafy.com.br/v1`, with fault injection and a request log the tests assert on. The sandbox does not serve the webhook endpoint API yet, so the simulator emulates `/accounts/{accountId}/webhooks/endpoints` in memory (the plan limit is configurable; OAuth tokens need `webhooks:write` and receive their signing secret only in the creation response) and, on request, delivers events signed as Assinafy does (or with another key) to the registered URLs. Scenarios, run one file at a time in name order:

1. Install: object, relation fields, view, navigation item, record page tabs and widgets, command menu items, timeline activity types, logic functions, front component bundles and both connection providers; the health check warning without a credential.
   The next two files script every Assinafy answer, so they make no document call to the sandbox: an envelope with an embedded session, and a PDF whose keyed send is followed by a signed `signer_replaced` delivery that replaces the stored signer.
2. API key: context, prepare, send (record, signers, timeline entry), idempotent retry, refresh, resend quote and confirmed resend, cancel, discard of an own upload and refusal of another member's; a template send when the sandbox lists a ready template with one signer role (`ASSINAFY_LIVE_TEMPLATE_ID` picks one), skipped with the reason otherwise.
3. Faults: a rejected credit ceiling (`COST_CHANGED`, no upstream send or retry), a billable assignment accepted upstream but answered 500 (`UNCERTAIN`, reconciled by the sync cron), a refused API key (`RECONNECT_REQUIRED`, failing health check), a rate-limited read (`RATE_LIMITED`).
4. OAuth: personal and shared connections (authorization code, client authentication, PKCE), token refresh and rotation, a refused refresh (Twenty drops the connection without flagging it, and the call goes out as the next candidate, the shared connection), narrowed scopes (a template send without `templates:write` answers `INSUFFICIENT_SCOPE` without flagging the connection, requires a template with a signer role; a connection without `templates:read` is flagged by the template listing), revoked grants (`RECONNECT_REQUIRED` with no fallback to the shared connection, failing health check), signed webhook registration and delivery with OAuth alone, and disconnects, flagged connections included, that send no revoke because Twenty withholds the client secret from functions.
5. Sync cron and pending-upload purge: statuses sync; an unsent upload older than 24 hours is deleted, one a send still references is kept.
6. Workflow action: a manual workflow sends and returns the record; a paid (WhatsApp) send with `maxCredits` 0 sends nothing and deletes its upload, or keeps it on the pending-upload list for the purge while Assinafy is still processing it (`COST_LIMIT_EXCEEDED` and `INSUFFICIENT_RESOURCES`, tested with fixed simulator estimates for sufficient and insufficient balance so a paid sandbox plan is not required). The action runs in Twenty's worker, which may see an application variable change only after its 10-second workspace cache memoization, so a run that answers `NOT_CONNECTED` (before any Assinafy call) or `ACCOUNT_REQUIRED` (the new key with the cleared account id, before any upload) is run again until the worker sees both variables.
7. AI tools: `get-signature-context-tool`, `propose-signature-request` and `get-assinafy-document-status`.
8. Webhooks: setting `ASSINAFY_WEBHOOK_EMAIL` shows the health check warning until the cron registers one signed endpoint at the public route; later runs keep it; a delivery signed with another key answers 401 and changes nothing; a signed delivery re-reads the document (200 `synced`); an event about a cancelled document answers 200 `ignored`; clearing the email removes the endpoint, and setting it again registers a fresh one, left on for the next scenario.
9. Contracts: root terms, revision conflicts, renewal and termination; a sanitized mirror, read-only amendments, signed contract events and periodic refresh after signature completion. The simulator implements contract routes in memory, including revision and renewal preconditions, because sandbox feature availability differs.
10. Uninstall: the hook removes the app's webhook endpoint and, because Twenty withholds the client secret from functions, sends no revoke; the object, fields, functions, front components, key-value rows and connections are gone; the registration variables remain.
11. Reinstall: a clean, working app.

Twenty memoizes workspace data, application variables included, for up to 10 seconds in both the server and the worker, so every switch of the Assinafy credential waits until the health check (which reads the variables) reflects it before the next step.

Prerequisites: Docker with the test container `twenty-app-dev-test` serving `http://localhost:2021`, `TWENTY_USER_ACCESS_TOKEN` (see Integration tests), and in `.env` `ASSINAFY_SANDBOX_API_KEY` and `ASSINAFY_SANDBOX_ACCOUNT_ID` (optionally `ASSINAFY_LIVE_TEMPLATE_ID`). For OAuth tests, also set `TWENTY_E2E_EMAIL` and `TWENTY_E2E_PASSWORD` in ignored `.env` for the same local member as the access token; the harness signs in and carries the session and OAuth nonce cookies through authorization and callback. Signers use `@example.invalid` addresses. The suite needs sandbox credentials, so it is not part of `yarn verify` or CI. Run sandbox suites sequentially to stay within the per-user rate limit; do not run `test:live`, `test:e2e` or separate sandbox probes together. The sandbox may lack production signing methods or paid plan features; transport tests cover every supported method/channel pairing, while completing biometric or certificate signing requires the corresponding production feature and an actual signer.

What it changes on the test server, and how teardown restores it:

- The simulator is copied into the container and started there on `127.0.0.1:4010` (loopback only, not published); the sandbox key and the generated simulator secrets reach it as environment variable names only. Teardown stops it and removes its files.
- The temporary app registers `https://localhost:2021/s/assinafy/webhook`; only that exact route is delivered over HTTP by the simulator, because the local test server has no TLS. Production route construction is unchanged.
- Newly created workflow fixtures wait 11 seconds for the worker’s 10-second metadata cache; cancellation checks wait for Assinafy processing.
- `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS` is set to `["localhost"]` through the admin panel, so Twenty's own OAuth calls reach the simulator. Teardown deletes the database config variable.
- The app registration's `ASSINAFY_CLIENT_ID` and `ASSINAFY_CLIENT_SECRET` are set to the simulator's client. The uninstall scenario resets them, and so does teardown.
- The app is installed from a temporary copy of the repository (without `node_modules`, `.git`, `.twenty`, `coverage` and `.env`; `node_modules` is linked) whose `src/constants/assinafy.ts` points the three Assinafy endpoints at the simulator, and whose `sync-assinafy-documents` cron pattern is parked on `0 0 1 1 *`, so no scheduled tick adds requests to the simulator log windows the tests count (the suite runs the cron body on demand). The setup fails if a production literal is not found exactly once. Teardown uninstalls the app and removes the copy. The repository, `yarn build` and anything published keep the production endpoints and schedule only.
- Teardown deletes unassigned drafts and cancels pending requests created by the suite.
- Twenty's seeded demo workspace runs a workflow that creates a company named after each new person's email domain, so every fixture set leaves one `assinafy-<run id>.invalid` company. Teardown deletes those companies last; the integration suite's teardown does the same.

The suite refuses any server other than `http://localhost:2021`, any container whose `SERVER_URL` differs, and a `NODE_ENV` other than `test` (test mutations are disabled outside the runner). Like `yarn test:integration`, it passes the explicit test environment to the CLI and regenerates the typed client, so never run it alongside another sync.

Set `E2E_KEEP_INSTALLED=1` to leave the simulation build installed, with its Assinafy API key variable set to the simulator's key, and the simulator running after the run, for a manual check in the UI: sign in at `http://localhost:2021`, and the app's Assinafy calls go through the simulator to the sandbox. OAuth Add connection does not work from a browser, because it redirects to the simulator's port, which is not published. The `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS` config variable also stays set; the registration's OAuth client does not, because the uninstall scenario resets it and nothing sets it again. The next `yarn test:e2e` run without the variable starts from scratch and restores the server in its teardown.

## User interface language

- Assinafy's only market is Brazil, so every user-facing string is written in Brazilian Portuguese directly as the source text: front components and their messages, object, field and select option labels, the view, tab, widget, command, navigation item and timeline labels, workflow action labels, variable labels and descriptions, and health check banners. There is no translation catalog; front-component strings still go through `t`, `msg` or `Trans`, with the pt-BR text as the message.
- `locales/en.json` is intentionally `{}`, so every Twenty locale shows the pt-BR source text. Do not add catalog entries, and do not run `yarn twenty app translations extract`: it would regenerate the catalogs from the source strings.
- Code identifiers, API values (select option values such as `PENDING_SIGNATURE`, object and field API names such as `assinafyDocument` and `signerCount`), error codes, `lastError` codes, code comments and log lines (`console.warn`, `console.error`) stay in English.
- Because the status option labels are pt-BR source text, native lists, filters and the app's panels show the same status names.

## Running logic functions by hand

```bash
yarn twenty app exec --name sync-assinafy-documents
yarn twenty app exec --name get-assinafy-document-status --payload '{"documentRecordId":"<assinafyDocument id>"}'
yarn twenty app exec --uninstall-hook
yarn twenty app logs --name sync-assinafy-documents
```

These need a remote added by signing in; Twenty refuses API-key remotes. Lifecycle hooks do not run during `apply`. `--uninstall-hook` runs the uninstall hook as the signed-in member, and the uninstall and disconnect hooks ignore any run a member starts (see Credential resolution), so use a real uninstall or a Settings disconnect to exercise revocation.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main`, on pull requests, weekly (Monday 06:00 UTC) and when the publish workflow calls it (`workflow_call`). Every job installs with `yarn install --immutable`, pins its actions to a commit SHA, gets a read-only `GITHUB_TOKEN` and no OIDC token, and does not keep the token in the checkout. A newer push cancels a pull request's running CI; runs on `main` and release runs always finish. Its two jobs run in parallel:

1. **Lint, unit tests and build** (no Twenty instance, so it reports in a few minutes): `yarn lint`, `yarn check:emails`, `yarn test:coverage`, then `yarn typecheck` and `yarn build` against the uninstalled Twenty client.
2. **Integration tests**: spawns a Twenty test instance with `twentyhq/twenty/.github/actions/spawn-twenty-app-dev-test` (image `v2.72.0`; the weekly run uses `latest` to catch platform changes early), runs `yarn test:integration` against it, which also syncs the app and generates the typed client, then runs `yarn typecheck` again against the generated client.

No job uses Assinafy credentials: the live, end-to-end and isolated production suites stay local. `.github/dependabot.yml` opens weekly pull requests for the pinned actions and the npm dependencies.

## Publishing

The app is published to npm as `@assinafy/twenty-app` and listed in the Twenty marketplace through the `twenty-app` keyword.

1. Bump `version` in `package.json`; each release must be strictly higher than the last.
2. Add the release to CHANGELOG.md.
3. Run `yarn test:integration` against a test instance (it syncs the app and generates the typed client), then `yarn verify`.
4. Tag the commit `vX.Y.Z` (matching `package.json`) and push the tag.
5. `.github/workflows/publish.yml` runs the full CI suite (it calls `ci.yml`), then its `publish` job, the only job with an OIDC token (`id-token: write`), runs in the `release` environment. It fails unless the run is for a tag named `v<package.json version>` on a commit of `main`, installs without the dependency cache and runs `yarn twenty app publish`, which builds the package and runs `npm publish --access public --provenance` on the output. Releases never run in parallel. The workflow can also be started by hand from the Actions tab, on the release tag; a run on a branch fails the tag check.

One-time setup:

- On npmjs.com, open the package → Settings → Trusted Publisher and register this repository with the `publish.yml` workflow (`npm trust github @assinafy/twenty-app --repo assinafy/twenty-crm-app --file publish.yml --allow-publish`). No npm token is stored in GitHub. npm accepts provenance only from a **public** GitHub repository, and provenance is what lets the app be claimed in Twenty.
- In the repository settings, the `release` environment accepts deployments only from `v*` tags.

After the first publish:

- **Claim the app:** in the owner workspace, open Settings → Applications → Developer, enter `@assinafy/twenty-app` under Claim an application, select Look up, then Claim with GitHub (signed in as an owner of the GitHub organization that owns the repository).
- **Catalog sync:** Twenty imports npm packages into the marketplace catalog hourly.
- **Server variables on Twenty Cloud:** open the app under My apps, go to the Config tab and fill in `ASSINAFY_CLIENT_ID` and `ASSINAFY_CLIENT_SECRET` from an Assinafy OAuth application whose redirect URI is the Cloud server's `<SERVER_URL>/auth/apps/callback`.

### Release checklist

- [ ] Version bumped, CHANGELOG.md updated, tag matches the version.
- [ ] `yarn test:integration` and then `yarn verify` pass.
- [ ] Every file referenced by `src/application-config.ts` exists in `public/` (a unit test checks this). The manifest lists no `galleryImages`, so the Twenty CLI uses the development dependency `sharp` to generate a cover from `public/logo.svg`. Keep generated files out of Git. Place any future screenshots in `public/gallery/` and list them in `galleryImages` at 8:5 with synthetic `@example.invalid` data only.
- [ ] `engines.twenty` names the `.0` release of the oldest Twenty minor the app is tested on. Twenty compares it with the workspace's upgraded version, which stays at `.0` across patch releases, so `>=2.42.6` would refuse a 2.42.6 server.
- [ ] README.md matches the shipped behavior; it is the marketplace About page, so it stays plain markdown (no images, raw HTML or badges).
- [ ] The Assinafy OAuth application is verified by Assinafy (unverified applications show a warning and are limited to 25 Assinafy workspaces), registered as Confidential with all seven scopes and the exact redirect URI of every Twenty server that uses it.
- [ ] Server variables are set on the registration's Config tab for Twenty Cloud.

## Architecture

### Folders

| Path | Responsibility |
| --- | --- |
| `src/application-config.ts` | App manifest: marketplace metadata and the server and application variables. |
| `src/default-role.ts` | The app's least-privilege role. |
| `src/constants/` | Universal identifiers, Assinafy endpoints and scopes, limits, credential failure codes, document statuses, signer verification and notification methods, key-value store keys, the NOT_CONNECTED message shared by the server and the front end. |
| `src/objects/`, `src/fields/`, `src/indexes/` | The `assinafyDocument` object, the reverse relations on Person, Company and Opportunity, the unique `requestId` index. |
| `src/views/`, `src/navigation-menu-items/`, `src/page-layout-tabs/`, `src/command-menu-items/`, `src/timeline-activity-types/` | UI metadata. |
| `src/connection-providers/` | The shared and personal Assinafy OAuth providers (PKCE, form-encoded token requests, revocation through the disconnect hook). |
| `src/front-components/` | Four entry components; `components/` are rendering shells; `utils/` hold the testable logic (send-flow reducer, request builders, error and estimate messages, status display, the panel's remove, resend confirmation and error selection). The document panel and the Signatures tab are thin wrappers that render their body keyed by the selected record id, so Twenty's record navigation inside a mounted widget starts every state over. |
| `src/logic-functions/` | Entry definitions (routes, AI tools, workflow action, cron, health check, hooks); `handlers/` implement them, except the prepare and send routes, which call their services in `src/services/` directly; `utils/` build the handler context and shared guards. |
| `src/services/` | Business operations: prepare, estimate, send, signature and contract sync, sanitized contract storage, signer upsert, attachment download, pending-upload bookkeeping. |
| `src/assinafy-client/` | Assinafy client factory and credential resolution. |
| `src/data/` | Twenty queries and mutations, and the record mappers. |
| `src/utils/` | Input parsers and validators, error mapping, status mapping, cost normalization. |
| `src/types/` | Shared types. |
| `locales/` | `en.json`, intentionally `{}`: UI strings are pt-BR source text (see User interface language). |
| `scripts/` | `check-no-real-emails.mjs`. |
| `public/` | Logo and marketplace images (served publicly; never put private data there). |

### Front-component bundles

`frontComponentSharedDependencies` in `package.json` lists the runtime modules the four front components share (React, `react-dom/client` and the `twenty-ui` subpaths they import). The build bundles them once into `front-component-shared-dependencies.mjs` instead of into every component. When a front component imports a new `twenty-ui` runtime subpath, add it to that list.

### Request flow

1. A front component calls `callAppRoute('/s/assinafy/<route>', body)`, a `POST` through Twenty's `RestApiClient` with the member's session.
2. The logic function parses the body with a strict parser (unknown keys, bad UUIDs and out-of-range values are `INVALID_INPUT`), builds a `HandlerContext` and requires a signed-in member (`FORBIDDEN` otherwise). Record, attachment, request and other UUIDs are lowercased when parsed. `expiresAt` rejects impossible calendar dates (for example `2027-02-30` or `2027-02-29`) with reason `format` instead of rolling them over, and repeated template editor field ids are `INVALID_INPUT` `source.editorFields.fieldId:duplicate`.
3. The handler resolves an Assinafy credential, calls Assinafy and Twenty, and throws `AppFailure(code, message, details)` for expected failures.
4. `toAppResult` always answers HTTP 200 with `{ ok: true, ... }` or `{ ok: false, error: { code, message, details } }`. Routes never answer 401, because the REST client would replay it. Unexpected errors become `INTERNAL` and are logged by error name only.
5. The front component maps `error.code` (and `details.field`/`details.reason` for `INVALID_INPUT`) to a pt-BR message with `getErrorMessage`. Anything that is not an envelope is treated as `INTERNAL`.

When the host requests approval of a proposal, `signature-request-tool-call` renders an `ApprovalCard` with `useToolCallApproval()`. Approve runs the draft tool with the original arguments. Reject declines it. Both actions are disabled while the host records the decision. On hosts that render the tool output as a card, the proposal prefills the member flow. When the host shows the result only in chat, start the send flow on the CRM record. Sending still requires a confirmed estimate.

AI tools use the same handlers with the tool input instead of a request body. The workflow action and the cron call handlers directly.

The context (`/s/assinafy/context` and `get-signature-context-tool`) includes `recentSends`: the record's `assinafyDocument` rows (matched on `personId`, `companyId` or `opportunityId`) created within `RECENT_SEND_WINDOW_MS` (1 hour) with any status except definite unsent `FAILED` attempts, newest first, at most `MAX_RECENT_SENDS` (5), as `{ documentRecordId, name, status }`. They are read with `userCore` (`findRecentSends`, which includes recoverable legacy processing failures and selects only `id`, `name` and `status`), so a member who cannot read `assinafyDocument` gets the same `FORBIDDEN` (`member_create_permission`) from the context route and the AI tool as from the send; any other read failure fails the context. The review step lists their name and status, with no link that would leave the flow, and keeps Send for signature disabled until the member ticks the acknowledgement; the AI tool description tells the model to warn about them.

### Credential resolution

- **Providers:** `assinafy` (Assinafy compartilhada, `WORKSPACE`) retains its existing universal identifier; `assinafy-personal` (Assinafy pessoal, `USER`) creates owner-only connections. Twenty fixes scope on the provider, not on each authorization request. Both reuse the OAuth client configuration and disconnect hook.
- **Kinds:** `personal` (a member's own connection), `shared` (a workspace-visible connection) and `apiKey` (`ASSINAFY_API_KEY`).
- **Interactive** (routes and AI tools, a member is present): the member's usable personal connections, then their own shared ones, then other shared connections, then the API key (`listInteractiveCredentials`). Connections are listed sequentially, because parallel listings race Twenty's token refresh.
- **Background** (cron, workflow, health check): the API key, then shared connections (`listBackgroundCredentials`). Personal connections are never used without their owner.
- `listAssinafyConnections` keeps only these two provider names and sorts every listing by name (numeric pt-BR collation, so "Assinafy #2" comes before "Assinafy #10"), then by id, because Twenty lists without an order; the order decides which credential comes first.
- **Sending** uses only the first interactive candidate (`selectSendCredential`), so a request never silently goes out from another Assinafy workspace. The workflow action (`selectWorkflowCredential`) uses the API key alone when it is set. Otherwise it resolves every shared connection, one after another, before any mutating call, sends with the first, and refuses with `ACCOUNT_REQUIRED` when they reach different Assinafy workspaces; a connection that fails to resolve fails the run. A rejected credential is never replaced by another. **Existing documents** use the first candidate whose Assinafy workspace matches the record's `assinafyAccountId` (`selectDocumentCredential`), skipping candidates that are rejected, lack a scope, are forbidden or need an account id; none matching is `FORBIDDEN`, or `RECONNECT_REQUIRED` when every candidate was rejected (401) or lacked a scope.
- **Account per credential** (`resolveCredentialAccount`): an OAuth grant must list exactly one Assinafy workspace (none: `RECONNECT_REQUIRED`, which flags the connection; several: `INTERNAL`); an API key uses `ASSINAFY_ACCOUNT_ID`, else its only workspace, else `ACCOUNT_REQUIRED`. `ACCOUNT_REQUIRED` therefore only concerns the API key (and the workflow check above).
- If Twenty cannot list connections, the call fails with `PROVIDER_UNAVAILABLE` (`details.provider: 'twenty'`, which the front end words as Twenty not answering); it never falls back to the API key, which would change the acting identity. A failed attachment download from Twenty carries the same detail.
- When the Assinafy workspace lookup (run for every credential before its other calls) or the template listing fails, a 401 (`RECONNECT_REQUIRED`) flags the OAuth connection for reconnect, and a 403 `insufficient_scope` flags it only when the missing scope is one the app requests and the connection lacks. Failures of later calls go back to the member as error codes without flagging the connection.
- Twenty's connection listing silently drops connections whose refresh failed (revoked, refresh token reused, or 30 days without a refresh: each refresh returns a refresh token valid for another 30 days). `detectExpiredConnections` runs on every listing of shared connections (interactive and background) and tracks only unflagged listed connections, as `{ missingSince }` in the key-value store. An id that stays missing for over an hour is probed with `getConnection` and flagged when that call fails, so the General tab shows it needs reconnecting. A connection Twenty lists with `authFailedAt` set is not tracked, so its reason is never overwritten. A connection flagged by the detector, already flagged, or gone (Twenty no longer finds it, on `getConnection` or when flagging) is forgotten; a reconnect lists the same id again, unflagged. Any other flagging failure leaves it unflagged for the next run. The stored value is compared with sorted keys, because Twenty stores it as jsonb, and saved only when it changed.
- Idle cron runs do not list connections (see Background sync), and Twenty runs the health check only on demand, so a shared connection used only by a rare workflow in a workspace without open documents or tracked contracts can reach 30 days without a refresh and expire.
- The disconnect and uninstall hooks do nothing when a member starts the run (`context.userWorkspaceId` set), because Twenty's `executeOneLogicFunction` lets any role with the Workflows permission run any app function; they log `FORBIDDEN` and return. Twenty runs the real hooks without a member. On hosts that still provide both client credentials, `revokeAssinafyGrant` asks Assinafy to revoke the available access token. Newer servers reserve `ASSINAFY_CLIENT_SECRET` for token exchange and refresh. If the client ID is configured but the secret is unavailable, the hook logs `CLIENT_SECRET_UNAVAILABLE` and skips the revoke request. Do not duplicate the secret in another variable. Twenty gives apps no refresh token. Revoking an access token blocks that token but does not invalidate its refresh token; removing the authorization in Assinafy Connected apps is required to end the connection completely. `getConnection` refuses a connection the app flagged, so the disconnect hook then reads its token from `listConnections`, which still returns flagged connections. The uninstall hook uses the tokens its single unfiltered listing already resolved, so each connection is read (and refreshed) once. Revocation is best effort and never blocks the disconnect or the uninstall.

### Known platform limitations

The first two issues were observed on Twenty 2.42; recheck them when qualifying a newer host release.

- Twenty 2.42 refreshed OAuth tokens without a lock, and Assinafy ends a grant when a refresh token is reused. Two concurrent calls on a connection whose token is older than 55 minutes can therefore end the connection; the member then reconnects.
- Twenty 2.42.6 stored page layout widgets that reach an open browser through its live metadata updates without the configuration `__typename`, and its widget renderer shows "No Data" for a `FRONT_COMPONENT` widget whose configuration is not typed `FrontComponentConfiguration`. A browser that had Twenty open while the app was installed or reinstalled therefore shows "No Data" in the app's widgets until its site data is cleared; a fresh browser session renders them. Nothing in the app can change this.
- Right after an uninstall, record pages that were open can throw "Cannot resolve morph junction metadata" in Twenty's front end until they are reloaded.
- A workflow started by a database event, a cron or a webhook runs its code steps without a member, like the real lifecycle hooks, so a code step that targets the disconnect or uninstall hook's function passes the member-run guard: the app cannot tell it from Twenty's own run. A role with the Workflows permission can revoke Assinafy access tokens this way; no token, signer data or billable call is exposed, and members reconnect. The guard stays because it still stops `executeOneLogicFunction` and manually started runs.
- Removing a workspace member (or the member deleting their account) runs Twenty's `ConnectedAccountOwnershipTransferService`: every connection the member owned, workspace-visible ones included, is archived with its tokens nulled. Twenty then calls only its own revoke, which does nothing because the provider declares no `revokeEndpoint`, and never runs the disconnect hook. The grant stays active in Assinafy until it lapses after 30 days without a refresh, and the connection disappears from the listings without being flagged (the detector forgets it as gone). The app cannot hook member removal. Remove a member's connections before removing that member, and end the authorization in Assinafy Connected apps.

### Token policy

`HandlerContext` carries two Twenty clients:

- `userCore` (default token: the member's permissions intersected with the app role) for everything the member must be allowed to see or do: reading the CRM record, its attachments and people, reading an Assinafy document before acting on it, creating a name-only reservation at send time, and checking update permission on the final claimed record.
- `appCore` / `appMetadata` (`runAs: 'application'`) for the unique `requestId` / `SENDING` claim, status and sync writes, signed-file uploads, the cron and workflows.

Every field of `assinafyDocument` except `name` is application-writable only, so members cannot forge statuses or links. Permission checks write the member-editable `name` back unchanged, never a protected field. A send first creates the reservation as the member, claims its protected fields as the application, and checks the member’s update permission on that final row before sending. This preserves record-level restrictions after the CRM relation is assigned. A duplicate claim removes only its unused reservation and returns the winner; another claim failure is recorded as definitely unsent (`FAILED`). Background callers use the application client directly.

### Signing methods

Email verifies and notifies by email; WhatsApp verifies and notifies by WhatsApp. ICP-Brasil A1/A3 certificates (`DigitalCertificate`) and biometric checks (`IdDocumentFaceMatchBasic`) allow either notification channel. Certificate signers require CPF/CNPJ, an individual signing step and a `virtual` assignment; the app's direct PDF path is virtual, and a template is virtual only when it has no fields assigned to signer roles. `summarizeTemplate` records that distinction, and `assertTemplateSigningMethods` rejects a certificate on a collect template before estimation or sending. Biometric signers require a checksum-valid CPF and can sign in parallel. `validateSigners` enforces the signer rules for the UI and server. `upsertSigners` sends government IDs only to Assinafy, before the assignment. The app never receives certificates, passwords, photos or biometric evidence. A biometric `InReview` result requires a decision in Assinafy; the signer may sign while review is pending, but certification waits. The panel and AI status summary show this, and `PENDING_IDENTITY_REVIEW` stays in the polling queue. Workflows support email/WhatsApp only because CRM contacts supply no government ID.

HTTP 403 with `PlanRestricted` or `FreePlanSignerLimit` reports `PLAN_RESTRICTED` or `SIGNER_LIMIT_REACHED` to the member. Use the same embedded flag in the estimate and the send of a PDF, template or envelope.

### PDF envelopes and embedded signing

For the member journey see [README.md](README.md#fluxo-completo-do-documento). Use the [function contracts](docs/ASSINAFY_API.md#app-function-payloads) for all route, hook, cron, health, AI and workflow inputs and outputs. The [envelope and session examples](docs/ASSINAFY_API.md#pdf-envelopes-and-embedded-signing) include full prepare, send and session bodies. The [SDK reference](docs/ASSINAFY_API.md#method-contracts) includes the provider schemas, headers and errors. Keep these aligned with the parsers, SDK calls and installed-app tests.

- The member can choose 2–20 distinct PDF attachments on the same record. The Envelopes feature is required. Everyone signs every file in parallel with a virtual assignment. Require an email for stable signer reuse and a sole signer for digital certificates. The workflow and AI proposals still take one source.
- Prepare uploads each attachment under its file name and binds the pending entry to the attachment, member and account. Wait up to 30 seconds for metadata after uploading. A fresh preparation uploads the group again. Never reuse a group upload as an individual PDF. Retain the 23-hour cutoff for sending and the 24-hour minimum for cleanup.
- Quote with actual signer IDs. Missing signer profiles may be created during preparation. Defer existing profile updates until the confirmed estimate matches and every row passes the member permission checks. Each PDF has a separate row. Only the primary row uses the caller’s request ID. Use a single credential and one `envelopes.create` call with the confirmed ceiling, primary idempotency key and zero retries.
- Record a shared application-only `assinafyEnvelopeId`. A malformed success or lost response leaves all claimed rows uncertain. Poll each PDF for assignment, envelope ID, files and status. Reconcile contracts individually. Direct group cancellation and resends to Assinafy. Never cancel or resend through a child document.
- Embed is opt-in per Email or Whatsapp signer, including templates and envelopes. An administrator registers the exact origin of `TWENTY_API_URL` in the same Assinafy workspace and configures its API key and Embed entitlement. Normal invitations remain enabled. The app reads the origin list without editing it.
- `POST /s/assinafy/documents/embed-session` takes only `documentRecordId`. Require a readable pending record, the current verified member from Twenty metadata, matching user workspace ID and email, and an unfinished embedded signer on both the record and live assignment. Use the same-account API key for this operation. OAuth application tokens cannot manage origins. Never infer identity from the contact, record owner or form.
- Host `signing/assinafy-sign.html` at `/assinafy-sign.html` on the registered Twenty server origin. Serve it as `text/html` with no redirects, tracking or injected scripts. Use HTTPS, except on loopback. Keep the version marker. The server verifies the page before creating a session. The marketplace install cannot publish this file to a host’s web root.
- Twenty runs front components in a worker. Open the signing page in a new tab so the browser SDK can perform the required origin handshake. Only the single-use token goes in the fragment, which is cleared before the pinned SDK loads. Allow the integrity-checked `@assinafy/embed-sdk` 1.1.5 script from jsDelivr and frames from `https://app.assinafy.com.br`. The client has five minutes to open the link. Treat page events as display hints. Return to the panel and refresh from the provider. Without a configurable origin or page, use the normal invitation.
- For notification history, use the most recent send attempt. Subscribe to `signature_requested` for both invitations and reminders. The separate reminder event would duplicate that read. `signature_request_delivered` and `signature_request_opened` trigger a fresh read just like `signature_request_delivery_failed`. Show delivery separately from completion or identity review. Map `FreePlanEmailLimit` and `FreePlanEmailLimitExceeded` on HTTP 429 to `EMAIL_LIMIT_REACHED` and never replay the invitation automatically.

### Status lifecycle

Notification delivery state follows the most recently sent invitation. A delayed failure notification for an older send cannot replace a newer invitation's status; `failed_at` is used only when the entry has no `sent_at`.

`pending_identity_review` maps to `PENDING_IDENTITY_REVIEW` until the account approves or declines the biometric review in Assinafy. The five identity-verification/review events trigger the same document re-read as signature events.

Cancellation is available in `PENDING_SIGNATURE` and `PENDING_IDENTITY_REVIEW`. The member must have update permission; the handler calls `PUT /documents/{documentId}/cancel`, keeps the provider document and preserves provider refusals if it cannot be cancelled. Resends remain limited to pending signatures whose signer was notified and has not completed.

```text
send ──► SENDING ──► PENDING_SIGNATURE ──► CERTIFICATING ──► CERTIFICATED
            │               │    ▲               (signed files pending)
            │               │    └── EXPIRED (deadline extended in Assinafy)
            │               ├──► REJECTED_BY_SIGNER
            │               ├──► CANCELLED (cancelled from Twenty, Assinafy rejected_by_user, or 404)
            │               ├──► UNKNOWN (processing failed after sending; may recover)
            │               └──► UNKNOWN (unrecognized Assinafy status)
            ├──► FAILED     (a failure that proves nothing was sent, or NOT_SENT once confirmed unsent)
            └──► UNCERTAIN  (timeout, 5xx, 408, 409 or an unexpected answer on a billable call, or an abandoned
                             template send past its lease)
```

- Assinafy statuses map through `mapAssinafyStatus`; draft statuses (`uploading`, `uploaded`, `metadata_processing`, `metadata_ready`) on a sent record read as `PENDING_SIGNATURE`.
- Assinafy `failed` after confirmed sending or assignment maps to `UNKNOWN` with `lastError = DOCUMENT_PROCESSING_FAILED`, stays in the polling queue and can recover to `CERTIFICATED`. An unassigned upload failure remains `FAILED`. Legacy `FAILED` records with `sentAt` or an assignment ID and no local error are normalized to the recoverable state by the shared record mapper; definite unsent failures keep their terminal status. Recent-send warnings, workflow duplicate checks and upload-reference checks include those legacy records.
- A sync never moves a record out of `CERTIFICATED`, `REJECTED_BY_SIGNER`, `CANCELLED` or a definite unsent `FAILED`. `EXPIRED` can return to `PENDING_SIGNATURE`. A final record also keeps its `lastError`: a failed refresh of it (network, 401, 429, 404 and so on) is only reported to the caller, never stored. Refreshing a `FAILED` record returns it unchanged without a credential or an Assinafy call, so the reason the send failed stays.
- `CERTIFICATED` is set only once every expected signed file (`certificated`, plus `pades` when Assinafy lists it) is stored in `signedDocument`; until then the record stays `CERTIFICATING` with `lastError = SIGNED_FILES_PENDING`.
- `UNCERTAIN` with an Assinafy document id resolves on the next sync: an assignment or a non-draft status means it was sent (`PENDING_SIGNATURE`); a draft without assignment, once the send lease has passed, means it was not (`FAILED`, `NOT_SENT`). A `SENDING` record past its lease without a document id (an abandoned template send) becomes `UNCERTAIN` with `lastError = UNCERTAIN` without any Assinafy call or credential, in the cron and on refresh (Atualizar or opening the panel) alike. A template send without a document id then stays `UNCERTAIN` until a member removes it. A template send whose 2xx answer carries no valid document id is recorded `UNCERTAIN` too, never `PENDING_SIGNATURE`.

### Contract management

`manage-assinafy-contract` exposes the authenticated `POST /s/assinafy/documents/contract` route. `parseContractInput` accepts only `get`, `set`, `renew` and `terminate` with a Twenty record UUID. The member reads the record through `userCore`; a mutation also passes `assertCanUpdateAssinafyDocument`. The record must have a confirmed `sentAt` and Assinafy document/account IDs. The handler resolves one matching credential and creates a client with `maxRetries: 0` for its read and mutation. The existing OAuth scopes cover contract reads (`documents:read`) and writes (`documents:write`); writes also require a plan with contract tracking.

The panel edits root-contract counterparty name, value/currency, start/end dates, automatic renewal, renewal months and notice days. Saving is explicit; renewing and terminating each require a confirmation modal. Expired contracts can be renewed, terminated contracts cannot be reopened, and active contracts cannot return to draft. Every mutation re-reads and checks `updatedAt`, then sends it as `updated_at`; renewal also sends the current `term` so a repeated request cannot renew twice. New terms omit the provider timestamp. Assinafy compares timestamps to the second, so concurrent writes within the same second may not conflict. A stale revision returns `CONTRACT_CHANGED`, a plan or permission refusal returns `CONTRACT_UNAVAILABLE`, and an uncertain mutation returns `CONTRACT_UNCERTAIN`. The panel requires a fresh read after a conflict or uncertain answer before allowing another mutation. No contract mutation is automatically replayed, and a successful provider write stays successful if storing its mirror fails.

`toContractSummary` permits only the root terms above, status, term and revision timestamp; amendments expose only kind, status, relation type, application time and revision timestamp. Amendments are read-only in Twenty. `storeContractSummary` writes application-only `contractStatus` (nullable SELECT), `contractDetails` (RAW_JSON) and `contractSyncedAt` (DATE_TIME). Taxpayer IDs, owner IDs, metadata, external references, related document names, amendment deltas and raw provider responses are excluded. These fields are independent of signature status, signed files and `lastError`. The termination reason remains in Assinafy's activity. Contract actions do not modify the PDF, cancel signatures or send invitations; Assinafy manages lifecycle notices under its notification preferences.

Opening the panel and contract webhooks discover tracked terms on existing Twenty documents. `findContractsToSync` polls records whose contract status is set, oldest `contractSyncedAt` first, including final signatures and documents older than 120 days. A failed read keeps the last known terms and advances the attempt timestamp; missing background credentials do the same. A 404 with `NoContractTerms` clears the mirror. Any other 404 is `NOT_FOUND`: the credential cannot see the document, so the last known terms stay. Complete route examples and SDK contracts are in [docs/ASSINAFY_API.md](docs/ASSINAFY_API.md#contract-management-in-twenty).

### Idempotency and uncertain outcomes

- The send flow mints `requestId` (a UUID) when the member selects Send for signature. After an `INTERNAL` answer (no envelope, so the outcome is unknown) it keeps the key and stays on the review step. While the key is kept, the reducer ignores draft edits and step changes, so only Revisar estimativa novamente and a retry with the same `requestId` remain. An `UNCERTAIN` answer, or a send answered with an `UNCERTAIN` or `SENDING` record, ends the flow on an error screen with no send or re-estimate action (only Abrir documento, from the returned record or from `details.documentRecordId`), so the member checks Assinafy before sending again. A definite failure, or a retry answered with a `FAILED` record, discards the key. A closed flow or a reloaded page starts with a new key, which is why the review step warns about `recentSends`.
- The send route checks only the format of `expiresAt` while parsing. `sendSignatureRequest` returns the existing record when the `requestId` is known, even when the deadline is now close or past. Otherwise it re-checks everything that cannot charge (deadline at least 65 minutes ahead, `SEND_MIN_EXPIRATION_MINUTES`; for a member send, an upload the calling member prepared in that Assinafy workspace, younger than `PENDING_UPLOAD_SEND_CUTOFF_MS`; the upload still an unsent draft of the same Assinafy workspace; the fresh estimate equal to the confirmed one in cents and documents), then claims a `SENDING` record through the unique `requestId` index before the billable call. A concurrent duplicate hits the unique index and returns the winner's record. A role that cannot create (or look up) `assinafyDocument` gets `FORBIDDEN` with `details.reason: 'member_create_permission'` before anything is sent.
- Prepare reuse and member sends accept only an upload the calling member prepared in that Assinafy workspace (its pending-upload entry, as the discard route requires), and only while that entry is younger than `PENDING_UPLOAD_SEND_CUTOFF_MS` (the 24 h TTL minus 1 hour). Entries with invalid creation timestamps are ignored before reuse, send or cleanup. Otherwise they answer `INVALID_STATE`, and the next review uploads the PDF again; this also covers an entry lost to the unlocked read-modify-write. Workflow sends skip the check: they send the upload they made in the same run. Both member discard and the purge can delete only once the upload reaches the 24 h TTL. The send cutoff at 23 h leaves a one-hour gap, longer than the send lease, before either can delete it. A discard before the TTL returns success without a provider call and retains the pending entry for cleanup.
- A send failure after the claim returns `details.documentRecordId` (the claimed record), so the front end can open it.
- PDF, envelope and template sends pass `max_total_credits` as credits rounded to two decimal places from the confirmed estimate. All three also pass `requestId` as `Idempotency-Key`, using the same credential with `maxRetries: 0` because the SDK otherwise retries keyed requests on 429. A 409 `CreditCeilingExceeded` proves nothing was charged and maps to `COST_CHANGED`; an unrecognized 409 or `IdempotencyKeyInUse` remains `UNCERTAIN`. A template whose cost rises during background processing can become `failed`; keep polling it as `UNKNOWN` and inspect it in Assinafy.
- Billable calls (`envelopes.create`, `assignments.create`, `documents.createFromTemplate`, `assignments.resendNotification`) are made exactly once and never retried. Network errors, timeouts, 5xx, 408, other 409s and unexpected errors on them become `UNCERTAIN`; any other failure of a send becomes `FAILED` with its code in `lastError`. A resend writes nothing to the record, so after an uncertain resend the status stays unchanged. The panel also treats an `INTERNAL` answer to a confirmed resend (a lost or unreadable response) as `UNCERTAIN`, so the member checks Assinafy instead of paying twice.
- After a confirmed send, the record update is attempted twice. If both fail, the member still gets a success; the record stays `SENDING` until its lease (120 s send timeout + 60 s) ends, and the next sync then resolves it like an `UNCERTAIN` record.
- Twenty never passes a retry count to workflow steps: its step retries ("Tentar novamente em caso de falha") always run with `retryCount` 0 and a fresh `requestId`. The workflow action is protected by (1) `deadlineMs` (start + `SEND_TIMEOUT_SECONDS` × 1000 − 10 s): the send refuses to start the billable call when now + `BILLABLE_CALL_BUDGET_MS` (35 s: the 30 s client timeout plus about 5 s to record) would pass it, with `PROVIDER_UNAVAILABLE`, the claim recorded `FAILED` and nothing charged; (2) `findPreviousAttempt`: a non-`FAILED` `assinafyDocument` (or a recoverable legacy processing failure) for the same record id and name created within `SEND_LEASE_MS` makes the run return `UNCERTAIN` with that record before any upload, estimate or billable call; only the read-only workspace lookup of the workflow credential and, for a template, the template listing that supplies the name run before the check (a failed read fails closed with `INTERNAL`); (3) `retryCount > 0` returning `UNCERTAIN`, kept as a fallback. Builders must still leave the step retry off. Residual risk: a response that trickles in can outlive the client's socket-idle timeout.
- The workflow action compares its send estimate with `maxCredits` in cents (`assertWithinCreditLimit`, the limit rounded down to whole cents) before sending, and never resends. When a run fails before the claim, or its claim ends `FAILED`, it deletes its upload with `deleteUnsentUpload`; it leaves the upload to the purge when fewer than `BILLABLE_CALL_BUDGET_MS` remain before the deadline, when the claim is `UNCERTAIN`, or when the claim cannot be read.
- Resends quote first (`estimateResendCost`), show the quoted credits and require member confirmation even for a free invitation. They resend only at the cost the member confirmed (`expectedTotalCredits`, re-checked with `assertEstimateUnchanged`). Only the member-facing route resends.
- Details must include `assignment`. A draft requires explicit null. If the key is missing, keep the pending entry for a later check. The discard route, workflow cleanup and scheduled purge request `unassigned_only=true` so Assinafy checks for an assignment atomically. A concurrent assignment returns HTTP 409 `DocumentAssigned`. Discard reports `INVALID_STATE` and the purge stops tracking the upload without counting a deletion.
- `deleteUnsentUpload` (the discard route and the workflow's cleanup) deletes only an unsent draft of the same Assinafy workspace, or an unassigned upload whose Assinafy processing failed (`isDeletableUpload`); such an upload is never reused or sent. Right before the delete it checks with `appCore` that no record other than a definite unsent `FAILED` attempt references the upload (`findUploadReference`); otherwise it fails with `INVALID_STATE` and the pending entry stays. A send claims its `SENDING` record before assigning the upload, so a claim made before that check blocks the delete. The discard route also refuses (`INVALID_STATE`) an upload that is not in the pending-upload store with the caller's `userWorkspaceId` and the same Assinafy workspace; only entries at least `PENDING_UPLOAD_TTL_MS` old reach `deleteUnsentUpload`. Workflow uploads are stored without a member, and their definite failed-send cleanup remains immediate. With personal credentials alone, a discarded upload needs background access from a shared connection or API key, a member discard after the TTL while the entry remains, or manual removal in Assinafy. A 404 (already gone) counts as success and forgets the entry. A 400 (Assinafy still processing the upload) also counts as success, so the discard route answers `{ ok: true }` and the workflow cleanup logs nothing, but nothing is deleted and the entry stays for the pending-upload purge (see Background sync).

### Background sync

`sync-assinafy-documents` runs every 15 minutes with a 240 s timeout and stops starting new records at 80% of it. It selects up to 50 records, oldest `lastSyncedAt` first: statuses `PENDING_SIGNATURE`, `PENDING_IDENTITY_REVIEW`, `CERTIFICATING` and `UNKNOWN`, `UNCERTAIN` with a document id, and `SENDING` past its lease. Confirmed sends are windowed by `sentAt` (the last 120 days); unconfirmed ones (`UNCERTAIN` and `SENDING`, which have no `sentAt`) by `createdAt`. It lists background credentials only when there is work (signature records, tracked contracts, expired uploads or webhook reconciliation), so idle runs do not refresh tokens. Each record syncs with the credential that reaches its `assinafyAccountId`; a record without an Assinafy document (an abandoned template send) settles without one; any other record without a matching credential gets `lastError = NO_CREDENTIAL` and moves to the back of the queue.

The same run selects up to 50 tracked contracts, ordered by their independent `contractSyncedAt`, without the signature date window. Signature and contract work alternate within the shared time budget, so neither queue can indefinitely delay the other. Contract failures preserve signature fields and the last known contract terms.

The run ends with the pending-upload purge. The pending-upload list (`KV_PENDING_UPLOADS`) keeps the newest `MAX_PENDING_UPLOADS` (200) entries; an eviction logs `console.warn` with code `PENDING_UPLOADS_EVICTED`, and an evicted upload is never purged or discardable. Twenty's key-value store has no compare-and-swap, so the list is written without a lock and a concurrent write can drop an entry. The purge deletes uploads older than 24 hours (`PENDING_UPLOAD_TTL_MS`) that Assinafy still reports as unsent drafts, or as unassigned uploads whose processing failed, of the same Assinafy workspace, and that no record other than a definite unsent `FAILED` attempt references. Recoverable processing failures with send evidence still block deletion. A 404 forgets the entry. Any expired entry that is not deleted (no background credential reaches its workspace, for example one uploaded through a personal connection; a send still references it; or its check or delete keeps failing, a 400 while Assinafy still processes the upload included) is kept for later runs and forgotten without being deleted at 7 days (`PENDING_UPLOAD_MAX_AGE_MS`), so it does not keep every run listing credentials. The purge re-reads the list before writing it and removes only the entries it dropped, so uploads recorded while it runs are kept.

### Webhooks

Webhooks are off until an admin fills `ASSINAFY_WEBHOOK_EMAIL` (Assinafy requires a contact email for delivery-failure notices; a value that is not an email address counts as blank). While it is set, or while the key-value store still lists endpoints, `sync-assinafy-documents` lists the background credentials on every run and calls `reconcileWebhookEndpoints` after the purge. The first resolved credential of each Assinafy workspace manages that workspace's endpoint:

- `listEndpoints`; any endpoint whose URL (without the query string) is the app's route but is not the stored endpoint is deleted first. It holds a slot and a token the app no longer knows (an entry lost, the app reinstalled).
- Email set, no stored endpoint (or Assinafy no longer lists it): `createEndpoint` with name `Twenty`, `<route>?token=<32 random bytes, base64url>`, the email, `WEBHOOK_EVENTS` and `signing_enabled: true` for both API keys and OAuth. Store `secret` from the creation response: OAuth cannot read it later. A missing secret fails registration; the next run replaces the orphan. Legacy unsigned OAuth endpoints or endpoints with signatures disabled are deleted and recreated with a new token and known secret.
- Email set and the stored endpoint listed: `updateEndpoint` only when its URL, email or events differ or it is inactive.
- Email blank: the stored endpoint is deleted.

The route is `getWebhookRoute()`: `TWENTY_FUNCTIONS_URL` when Twenty sets it, else `TWENTY_API_URL` + `/s`, plus `/assinafy/webhook`; without either the run logs `NO_WEBHOOK_URL` and changes nothing. Entries (`KV_WEBHOOK_ENDPOINTS`: account id, endpoint id, URL, email, token and secret or null) are written once per run. A workspace no credential reaches keeps its entry; a failure (a 403 for no free slot or a missing `webhooks:write`, an outage) logs `webhooks: endpoint not reconciled` with its code and keeps the previous entry for the next run. The uninstall hook runs the same reconciliation with a blank email, using the API key and every listed connection, before it revokes the tokens.

`assinafy-webhook` (`POST /s/assinafy/webhook`, `isAuthRequired: false`, forwarding `webhook-id`, `webhook-timestamp` and `webhook-signature`) finds the stored endpoint whose token matches the `token` query parameter (constant-time comparison) and, for a signed endpoint, verifies the signature over the raw body with `WebhookVerifier.verifySignature` (five-minute tolerance). Anything else answers 401 `unauthorized` before any read. An authenticated event whose `account_id` is the endpoint's workspace and whose `object` is a `Document` re-reads the matching record, as the application and with the background credential of that workspace. Contract events use `syncAssinafyContract`, including records with final signature statuses; other events use `syncAssinafyDocument` and skip final signature records. Unknown documents, documents of another workspace and unsupported object types answer 200 `ignored`. The event type selects the read; payload terms and other body data are never trusted or stored. A failed re-read logs its code and answers 200 `failed`: Assinafy does not retry it, and the cron picks up already tracked records as usual. If the first contract event could not be read, opening the contract panel discovers it. The route's workspace comes from the request host, so on a self-hosted server with several workspaces and no per-workspace domains a delivery can reach a workspace that does not hold its token and is refused.

The app subscribes to the sixteen signature, delivery, expiration and identity events in `WEBHOOK_EVENTS`, plus eight contract events: `document_contract_updated`, `document_contract_renewal_notice`, `document_contract_expiring`, `document_contract_expired`, `document_contract_renewed`, `document_contract_terminated`, `document_contract_amended` and `document_contract_amendment_updated`. Reconciliation updates subscriptions on existing app endpoints. Each contract event identifies its document in `object.id`; the app reads only that document's terms, without copying related documents.

## Assinafy API usage

Production endpoints only: `https://api.assinafy.com.br/v1` and `https://auth.assinafy.com.br/oauth/authorize`. Clients are created per credential and invocation with a 30 s timeout and 2 retries (5 s and no retries for the health check); the SDK never retries non-idempotent calls. Interactive contract operations use a client with no retries for their read and write. The document details response includes the assignment. Status sync uses the SDK’s `expand` option to request `envelope_id`.

| Operation | SDK method | Endpoint | Scope |
| --- | --- | --- | --- |
| Resolve the Assinafy workspace | `workspaces.list()` | `GET /accounts` | none |
| List templates (4 pages of 50) | `templates.list()` | `GET /accounts/{accountId}/templates` | `templates:read` |
| Upload the PDF | `documents.upload()` | `POST /accounts/{accountId}/documents` | `documents:write` |
| Read a document with its assignment | `documents.details()` | `GET /documents/{documentId}` (sync adds `?expand=envelope_id`) | `documents:read` |
| Estimate the envelope | `envelopes.estimateCost()` | `POST /accounts/{accountId}/envelopes/estimate-cost` | `documents:write`* |
| Send the envelope (billable) | `envelopes.create()` | `POST /accounts/{accountId}/envelopes` | `documents:write` |
| Verify the registered Twenty server origin | `embed.listOrigins()` | `GET /accounts/{accountId}/embed-origins` | API key |
| Open an embedded session | `embed.createSession()` | `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/embed-sessions` | API key |
| Estimate a PDF request | `assignments.estimateCost()` | `POST /documents/{documentId}/assignments/estimate-cost` | `documents:write`* |
| Estimate a template request | `documents.estimateCostFromTemplate()` | `POST /accounts/{accountId}/templates/{templateId}/documents/estimate-cost` | `templates:read`* |
| Create or reuse a signer | `signers.create()` | `GET /accounts/{accountId}/signers?search=` then `POST /accounts/{accountId}/signers` | `documents:read`, `documents:write` |
| Update a signer | `signers.update()` | `PUT /accounts/{accountId}/signers/{signerId}` | `documents:write` |
| Send a PDF (billable) | `assignments.create()` | `POST /documents/{documentId}/assignments` | `documents:write` |
| Send a template (billable) | `documents.createFromTemplate()` | `POST /accounts/{accountId}/templates/{templateId}/documents` | `documents:write`, `templates:write` |
| Estimate a resend | `assignments.estimateResendCost()` | `POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/estimate-resend-cost` | `documents:write`* |
| Resend an invitation (billable) | `assignments.resendNotification()` | `PUT /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/resend` | `documents:write` |
| Download signed PDFs | `documents.download(id, 'certificated' \| 'pades')` | `GET /documents/{documentId}/download/{artifact}` | `documents:read` |
| Cancel a request and retain its provider files and history | `documents.cancel()` | `PUT /documents/{documentId}/cancel` | `documents:write` |
| Discard or purge an unsent upload | `documents.delete()` | `DELETE /documents/{documentId}?unassigned_only=true` | `documents:write` |
| Read contract terms | `contracts.get()` | `GET /accounts/{accountId}/documents/{documentId}/contract` | `documents:read` |
| Save root contract terms | `contracts.set()` | `PUT /accounts/{accountId}/documents/{documentId}/contract` | `documents:write` |
| Renew the contract | `contracts.renew()` | `POST /accounts/{accountId}/documents/{documentId}/contract/renew` | `documents:write` |
| Terminate the contract | `contracts.terminate()` | `POST /accounts/{accountId}/documents/{documentId}/contract/terminate` | `documents:write` |
| List webhook endpoints | `webhooks.listEndpoints()` | `GET /accounts/{accountId}/webhooks/endpoints` | `account:read` |
| Create a signed webhook endpoint | `webhooks.createEndpoint()` | `POST /accounts/{accountId}/webhooks/endpoints` | `webhooks:write` |
| Update a webhook endpoint | `webhooks.updateEndpoint()` | `PUT /accounts/{accountId}/webhooks/endpoints/{endpointId}` | `webhooks:write` |
| Remove a webhook endpoint | `webhooks.deleteEndpoint()` | `DELETE /accounts/{accountId}/webhooks/endpoints/{endpointId}` | `webhooks:write` |
| Revoke an access token | `oauth.revokeToken()` | `POST /oauth/revoke` | none (client credentials) |

Assinafy's API reference states that `GET /accounts` needs no scope and names none for the other endpoints; their scopes follow the scope descriptions of Assinafy's OAuth integration guide. \* marks the estimate endpoints, which those descriptions do not mention. The app requests all seven scopes, so each call is covered.

Reference: https://api.assinafy.com.br/v1/docs, including its OAuth integration guide.
