# Assinafy API integration reference

This reference covers every Assinafy SDK method and direct Assinafy endpoint called by the shipped Twenty app, plus the OAuth token endpoint handled by Twenty. The full SDK resource reference for operations outside this app is available in [the official TypeScript SDK documentation](https://github.com/assinafy/typescript-sdk/tree/main/docs). Use the [live Assinafy API reference](https://api.assinafy.com.br/v1/docs) and [OpenAPI document](https://api.assinafy.com.br/v1/docs/openapi.json) as the contract authority.

## App coverage and function contracts

### Feature coverage

The Twenty app sends single PDFs, PDF envelopes and templates. It tracks invitations and signatures, offers embedded sessions to matching verified members, stores signed files, and manages root contract terms. Amendments are read-only. The app creates and quotes envelopes. Manage the group, resend its invitations or cancel it in Assinafy. Administrators register the Twenty server origin there.

OAuth connections use separate Twenty providers: `assinafy` has `WORKSPACE` scope and `assinafy-personal` has `USER` scope. Both request the same Assinafy permissions, use PKCE and form-encoded token exchange, and share a disconnect hook. Personal credentials require their owner; background work uses shared credentials or the API key.

### App function payloads

All member routes below are `POST` under `/s/assinafy`; the function receives a Twenty `RoutePayload` whose parsed `body` is the JSON shown. The three tools receive that JSON directly. Both require a member and return HTTP 200 with `{ "ok": true, ...result }` or `{ "ok": false, "error": { "code": "INVALID_INPUT", "message": "Campo recordId: formato inválido.", "details": { "field": "recordId", "reason": "format" } } }`. `details` is optional; input errors can also include the zero-based signer/field `index`. Unknown input keys are refused. Twenty UUIDs and Assinafy IDs are different identifier domains.

| Function | Route or trigger | Input | Success payload after `ok: true` |
| --- | --- | --- | --- |
| `get-signature-context` | `/context` | `{ "recordId": "<CRM UUID>" }` | Context below. |
| `get-signature-context-tool` | AI tool | Same record input. | Same context. |
| `prepare-signature-request` | `/prepare` | Signature request below. | Prepared request below. |
| `send-signature-request` | `/send` | Signature request plus confirmation fields below. | Document summary below. |
| `discard-upload` | `/discard` | `{ "assinafyDocumentId": "<upload ID>", "accountId": "<account ID>" }` | No other fields. Before 24 hours, acknowledges retention for later cleanup. |
| `refresh-assinafy-document` | `/documents/refresh` | `{ "documentRecordId": "<Twenty UUID>" }` | Document summary. |
| `create-assinafy-embed-session` | `/documents/embed-session` | Same document input. | `{ "url": "<single-use URL>", "expiresAt": "<ISO date>" }`. |
| `cancel-assinafy-signature-request` | `/documents/cancel` | Same document input. | Document summary. |
| `resend-assinafy-signature-request` | `/documents/resend` | Resend input below. | Quote or document summary. |
| `manage-assinafy-contract` | `/documents/contract` | `get`, `set`, `renew` or `terminate`; full shapes in Contract management in Twenty below. | `{ "contract": <root, amendment or null> }`. |
| `get-assinafy-document-status` | AI tool | Same document input. | `{ "document": <DocumentSummary>, "text": "<pt-BR status and signer summary>" }`. |
| `propose-signature-request` | AI tool | Proposal input below. | `{ "proposal": <proposal below> }`. |
| `send-for-signature-workflow` | Workflow | Workflow input below. | Dedicated workflow result below. |
| `sync-assinafy-documents` | Cron, every 15 minutes | Payload ignored; application execution context. | `{ "found": 2, "synced": 2, "failed": 0, "skipped": 0, "purged": 0 }`, without an `ok` wrapper. Counts cover the independently queued signature and contract records. |
| `health-check` | Twenty health check | No input. | Health result below, without an `ok` wrapper. |
| `on-assinafy-disconnect` | Connection hook | `{ "connectedAccountId": "<Twenty connection UUID>" }` and system execution context. | No payload (`void`); access-token revocation requires both client credentials and is best effort. Member-triggered runs do nothing. |
| `uninstall` | Uninstall hook | Payload ignored; system execution context. | No payload (`void`); removes owned webhook endpoints and requests access-token revocation when both client credentials are available. Member-triggered runs do nothing. |
| `assinafy-webhook` | Public `/webhook?token=<endpoint token>` | Signed provider event below. | `{ "outcome": "synced" }`, `ignored` or `failed` with HTTP 200; `unauthorized` with HTTP 401. No app `ok` wrapper. |

Single PDF request with all nullable fields

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce"},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":null}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":null}
```

For a template, `source` is `{ "type": "TEMPLATE", "templateId": "<provider ID>", "editorFields": [{ "fieldId": "<provider field ID>", "value": "Texto" }] }`; every signer fills exactly one `roleId`, and `assinafyDocumentId` stays null. PDF retries reuse the upload ID returned by preparation. `name` is required (200 characters maximum), `message` permits 1,000 characters, and there are 1–20 signers and at most 50 editor fields of 500 characters. Expiration is null or an ISO timestamp with a timezone, at least 60 minutes ahead for preparation and 65 at send time. Signing methods and required contact/identity data follow Signing payloads below.

`/send` adds `requestId` (a fresh UUID retained across retries), `accountId`, `expectedTotalCredits` (nonnegative number) and `expectedDocuments` (nonnegative integer). These are the values the member confirmed, never a price chosen by the caller. The internal workflow `deadlineMs` is not accepted by the member route. A repeated request ID returns the existing document summary and does not send again. The member first creates a name-only reservation; the application atomically claims `requestId` and `SENDING` under the unique index. A member-scoped name update on the final row checks record permissions before any billable call. Concurrent losers remove only their unused reservation. A claim or final permission-check failure returns its record ID and leaves it definitely unsent.

Prepared request and normalized estimate:

```json
{"ok":true,"accountId":"account-example","accountName":"Workspace Exemplo","assinafyDocumentId":"document-example","estimate":{"documents":1,"totalCredits":0,"creditBalance":5,"documentBalance":10,"needsExtraDocument":false,"extraDocumentCost":0,"sufficient":true,"blockingReason":null}}
```

Template preparation returns a null document ID. Balances may be null; blocking reasons are null, `PendingPayment`, `InsufficientDocuments` or `InsufficientCredits`. `COST_CHANGED` can return `error.details.estimate` in this same normalized shape. A failed single-PDF estimate after upload includes `error.details.assinafyDocumentId` and `accountId` for safe reuse. A failed send after claiming its record includes `error.details.documentRecordId` for reconciliation.

Send this PDF after confirming the estimate

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce"},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":null}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":"document-example","requestId":"a33488cb-3432-48c6-adc9-d30df41815a7","accountId":"account-example","expectedTotalCredits":0,"expectedDocuments":1}
```

Prepare a template with one editor field and one signer role

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"TEMPLATE","templateId":"template-example","editorFields":[{"fieldId":"field-example","value":"Serviços"}]},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":"role-example"}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":null}
```

The template preparation response contains the quote

```json
{"ok":true,"accountId":"account-example","accountName":"Workspace Exemplo","assinafyDocumentId":null,"estimate":{"documents":1,"totalCredits":0,"creditBalance":5,"documentBalance":10,"needsExtraDocument":false,"extraDocumentCost":0,"sufficient":true,"blockingReason":null}}
```

Send the template after confirmation. Both sources use the same send route and return the document summary shown below.

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"TEMPLATE","templateId":"template-example","editorFields":[{"fieldId":"field-example","value":"Serviços"}]},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":"role-example"}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":null,"requestId":"645e317f-fd20-4d15-bb92-0bf618d92a7c","accountId":"account-example","expectedTotalCredits":0,"expectedDocuments":1}
```

Complete context payload (arrays illustrate every member shape):

```json
{"ok":true,"record":{"objectNameSingular":"person","id":"0fda299f-860a-4dad-893a-84cb5bc74a51","name":"Ana Exemplo"},"sendingAs":{"kind":"personal","accountId":"account-example","accountName":"Workspace Exemplo"},"backgroundSyncAvailable":true,"templates":[{"id":"template-example","name":"Modelo","documentName":null,"signerRoles":[{"id":"role-example","name":"Contratante"}],"editorFields":[{"fieldId":"field-example","label":"Objeto"}],"supportsDigitalCertificate":true,"unsupportedReason":null}],"attachments":[{"id":"96624b36-7c08-48cf-b021-f0f52ef02bce","name":"Contrato.pdf"}],"suggestedSigners":[{"personId":"0fda299f-860a-4dad-893a-84cb5bc74a51","name":"Ana Exemplo","email":"ana@example.invalid","phone":null}],"additionalContacts":[],"recentSends":[{"documentRecordId":"96624b36-7c08-48cf-b021-f0f52ef02bce","name":"Contrato anterior","status":"PENDING_SIGNATURE"}]}
```

Record kinds are `person`, `company`, `opportunity`; credential kinds are `personal`, `shared`, `apiKey`. Without a connection, `sendingAs` is null and templates are empty. `additionalContacts` uses the same shape as `suggestedSigners`; contacts' email and phone are nullable. A template's `unsupportedReason` is null, `UNSUPPORTED_ROLES` or `TOO_LARGE`.

Document summary after refreshing an embedded signer who opened the invitation

```json
{"ok":true,"documentRecordId":"96624b36-7c08-48cf-b021-f0f52ef02bce","status":"PENDING_SIGNATURE","name":"Contrato","signerCount":1,"signedCount":0,"signers":[{"id":"signer-example","name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","step":1,"notified":true,"completed":false,"deliveryFailed":false,"deliveryStatus":"opened","embedded":true,"declined":false}],"declineReason":null,"sentAt":"2026-11-24T12:00:00Z","completedAt":null,"expiresAt":null,"lastSyncedAt":null,"lastError":null}
```

`status` is one of `SENDING`, `PENDING_SIGNATURE`, `PENDING_IDENTITY_REVIEW`, `CERTIFICATING`, `CERTIFICATED`, `EXPIRED`, `REJECTED_BY_SIGNER`, `CANCELLED`, `FAILED`, `UNCERTAIN`, `UNKNOWN`. Name, dates, decline reason and last error are nullable. Stored signer verification/notification method, step, notified and completed can be null when the provider did not report them. Only biometric signers include `identityVerificationStatus`: null, `Pending`, `InReview`, `Approved`, `Declined`, `Expired` or `Abandoned`. Signing URLs and government IDs never appear. Signed-file links are read through Twenty's member-scoped record query, not returned in this summary.

The status tool takes the same record input as refresh

```json
{"documentRecordId":"96624b36-7c08-48cf-b021-f0f52ef02bce"}
```

It includes a Brazilian Portuguese summary. This example has no recorded send time.

```json
{"ok":true,"document":{"documentRecordId":"96624b36-7c08-48cf-b021-f0f52ef02bce","status":"PENDING_SIGNATURE","name":"Contrato","signerCount":1,"signedCount":0,"signers":[{"id":"signer-example","name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","step":1,"notified":true,"completed":false,"deliveryFailed":false,"deliveryStatus":"opened","embedded":true,"declined":false}],"declineReason":null,"sentAt":null,"completedAt":null,"expiresAt":null,"lastSyncedAt":null,"lastError":null},"text":"O documento \"Contrato\" está aguardando assinaturas. Assinaturas: 0 de 1. Signatários: Ana Exemplo (convite aberto)."}
```

Resend quote input is `{ "documentRecordId": "<Twenty UUID>", "signerId": "<provider signer ID>", "expectedTotalCredits": null }`. It returns `{ "ok": true, "estimate": <normalized estimate> }`. After confirmation, repeat with the quoted numeric credits; success returns the document summary. An uncertain resend must be checked in Assinafy before another paid call.

When Twenty requests approval, choosing **Preparar rascunho** passes the original tool input to the proposal handler. **Recusar** ends the request before the handler runs. Approval never starts a billable call.

Complete proposal input and output

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","sourceType":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce","templateId":null,"signerPersonIds":["0fda299f-860a-4dad-893a-84cb5bc74a51"],"name":"Contrato","message":null}
```

```json
{"ok":true,"proposal":{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce"},"name":"Contrato","message":null,"signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":null}]}}
```

Only `recordId` is required; an unspecified source is null and unspecified signers become an empty array. Contacts are read from CRM people. A template proposal has the template source with empty editor fields, completed by the member in the send flow. Proposal creation does not upload or send.

Complete workflow payload:

```json
{"attachment":{"id":"96624b36-7c08-48cf-b021-f0f52ef02bce"},"templateId":null,"signers":[{"id":"0fda299f-860a-4dad-893a-84cb5bc74a51"}],"person":{"id":"0fda299f-860a-4dad-893a-84cb5bc74a51"},"company":null,"opportunity":null,"name":"Contrato","message":null,"verificationMethod":"E-mail","expiresInDays":7,"maxCredits":0}
```

Record inputs also accept UUID strings. Exactly one of attachment/template is required; the link target is opportunity, else person, else company. Signers are 1–20 CRM people. Verification is `E-mail` or `WhatsApp`; absent means `E-mail`. `expiresInDays` is null or an integer from 1 to 365. `maxCredits` is nonnegative, defaults to zero, and numeric workflow strings are accepted. Template roles are filled in order; editor fields are unsupported. The result is always `{ "ok": true, "documentRecordId": "<UUID>", "status": "PENDING_SIGNATURE", "errorCode": null, "errorMessage": null }` or `{ "ok": false, "documentRecordId": null, "status": null, "errorCode": "NOT_CONNECTED", "errorMessage": "<pt-BR explanation>" }`; a failed attempt that already claimed a record returns its ID and status instead of nulls.

Health checks return `{ "status": "OK" }` or `{ "status": "WARNING", "title": "<pt-BR title>", "description": "<pt-BR explanation>", "action": { "label": "Definir chave de API" } }`. Error results use `status: "ERROR"`; a reconnect action also has `location: "#general"`. `action` is optional. Transient provider failures throw rather than reporting a credential error.

The webhook route requires the stored URL token and, for signed registrations, `webhook-id`, `webhook-timestamp`, `webhook-signature` over the original raw body. A minimal relevant event is `{ "account_id": "account-example", "event": "document_contract_updated", "object": { "type": "Document", "id": "document-example" } }`; additional provider fields are ignored. Contract events re-read terms, other document events re-read signature state. The signed event body never becomes the stored document or contract.

## Transport and authentication

The application calls `https://api.assinafy.com.br/v1` over HTTPS. OAuth consent uses `https://auth.assinafy.com.br/oauth/authorize`. Only the live suite uses `https://sandbox.assinafy.com.br/v1`; the end-to-end harness rewrites a temporary app copy to its simulator.

`AssinafyClient` receives either `apiKey` (sent as `X-Api-Key`) or `token` (sent as `Authorization: Bearer`). Never supply both. The resolved workspace ID is set as the client's `accountId`. The default timeout is 30 seconds and safe reads can retry twice. The app uses `@assinafy/sdk` 4.8.0 and configures billable assignment, envelope creation, template creation and resend calls without automatic replay. The app wraps those calls with `billable` to preserve uncertain outcomes. PDF, envelope and template sends include the confirmed `max_total_credits` ceiling, rounded to cents. All three set `Idempotency-Key` to the Twenty `requestId` with `maxRetries: 0`; a keyed request must not opt the app into the SDK's 429 retry behavior.

Successful JSON HTTP responses use `{ "status": 200, "message": "", "data": ... }`. Single-resource SDK methods return `data` directly; paginated list methods return `{ data, meta }` and `embed.listOrigins()` returns an array. `meta` comes from `X-Pagination-Current-Page`, `X-Pagination-Total-Count`, `X-Pagination-Page-Count` and `X-Pagination-Per-Page`. Downloads return bytes. OAuth responses have their own payloads.

## Signing payloads

All identifiers and contact data below are synthetic. Replace them with values resolved for the selected workspace. Expiration must be at least 65 minutes ahead when this app sends. The latest accepted value is `2106-02-07T06:28:15Z`. A1 and A3 use the same `DigitalCertificate` API value; the certificate stays with its owner.

Signer creation:

```json
{"full_name":"Ana Exemplo","email":"ana@example.invalid","whatsapp_phone_number":"+5511900000000"}
```

The WhatsApp phone is omitted for email invitations. A certificate or biometric signer additionally receives this update before assignment:

```json
{"government_id":"11144477735"}
```

The government ID is sent only to Assinafy and is never persisted in Twenty. Email verification sends `verification_method: "Email"` with `notification_methods: ["Email"]`; WhatsApp verification sends `"Whatsapp"` with `["Whatsapp"]`; certificate verification (`"DigitalCertificate"`, A1 or A3 certificate media chosen by the signer at signing time) takes either channel, chosen by the member. A certificate signer requires `method: "virtual"`: the certificate flow completes the signer's virtual item, while the ordinary signing endpoint refuses certificate signers and cannot submit placed `collect` fields. The SDK rejects a direct `collect` assignment before `assignments.estimateCost` or `assignments.create` makes a request, with `ValidationError.errors.code` set to `digital_certificate_requires_virtual_method`. For templates, the API derives the assignment method from its placed fields: certificate signers are accepted when no field belongs to a signer role and rejected for a `collect` template. The app reads those field placements and refuses the collect combination before the estimate. A CNPJ has 14 characters and may contain letters; the app sends it upper-cased without punctuation. Biometric verification (`IdDocumentFaceMatchBasic`) also accepts either notification channel, requires a checksum-valid CPF (CNPJ is rejected), and runs entirely in Assinafy with the signer’s consent. The app stores only the verification status, never photos, evidence or the government ID. An `InReview` result is approved or declined in Assinafy; `pending_identity_review` remains open and polled until that decision allows certification. Exactly one notification channel is sent per signer. The app assigns contiguous steps starting at 1 whenever a certificate signer is present, or when the member selects sequential signing. PDF and template estimates include the same `step` values as the subsequent send; the SDK preserves them in the HTTP payload.

Biometric PDF send (the same signer options apply to template roles):

```json
{"method":"virtual","max_total_credits":1.35,"signers":[{"id":"signer-example","verification_method":"IdDocumentFaceMatchBasic","notification_methods":["Whatsapp"]}]}
```

PDF, template and envelope estimates include `embedded: true` on the same signers as creation, so Assinafy checks the plan before confirmation. Template estimates also carry the role, channel, verification method and optional step.

PDF estimate for an embedded signer

```json
{"method":"virtual","signers":[{"verification_method":"Email","notification_methods":["Email"],"embedded":true}]}
```

PDF send:

```json
{"method":"virtual","max_total_credits":1.35,"signers":[{"id":"signer-example","verification_method":"DigitalCertificate","notification_methods":["Email"],"step":1}],"message":"Revise e assine o documento.","expires_at":"2027-01-01T23:59:59Z"}
```

Template estimate:

```json
{"signers":[{"role_id":"role-example","verification_method":"Whatsapp","notification_methods":["Whatsapp"]}]}
```

Template send:

```json
{"max_total_credits":1.35,"signers":[{"role_id":"role-example","id":"signer-example","verification_method":"Email","notification_methods":["Email"]}],"name":"Contrato","message":"Revise e assine o documento.","expires_at":"2027-01-01T23:59:59Z","editor_fields":[{"field_id":"field-example","value":"Valor preenchido"}]}
```

Send examples use a hypothetical confirmed ceiling of 1.35 credits; use the actual estimate. PDF and template sends also carry `Idempotency-Key: <requestId>` as an HTTP header. Optional null values are omitted from provider payloads. Template role and field IDs come from the template; Assinafy IDs are strings and are not Twenty UUIDs.

Cost response example:

```json
{"status":200,"message":"","data":{"documents":1,"credits":0.45,"needs_extra_document":false,"extra_document_cost":0,"total_credits":0.45,"breakdown":[{"code":"WhatsappNotification","name":"WhatsApp","cost":0.45,"quantity":1,"unit_cost":0.45}],"document_balance":10,"credit_balance":5,"has_sufficient_resources":true,"blocking_reason":null,"message":null}}
```

The price always comes from Assinafy, rather than a hardcoded tariff. `normalizeCostEstimate` requires nonnegative finite costs and nonnegative safe integer document counts. Missing or malformed billable amounts fail closed. Confirmation compares `total_credits` in cents and `documents` exactly. Resend estimates use the API's compact payload:

```json
{"total":0.45,"breakdown":[{"code":"WhatsappNotification","name":"WhatsApp","cost":0.45}],"credit_balance":5,"has_sufficient_credits":true}
```

## PDF envelopes and embedded signing

For two to twenty PDFs, send the following body to `POST /s/assinafy/prepare`. Each attachment UUID must be distinct and readable on the same CRM record. All signers sign all files in parallel. Each needs an email for stable profile reuse. A certificate signer must be the only signer. Preparation may create missing Assinafy signer profiles so the estimate can use their IDs. It does not update existing profiles, send invitations or charge the workspace.

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce","additionalAttachmentIds":["ca1bbff2-eafe-48bd-85d8-1168ada7eb4c"]},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":null,"embedded":true}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":null}
```

The response contains the ordered upload IDs. The envelope counts as one plan document. The estimate includes applicable notification, identity and per-document certificate costs.

```json
{"ok":true,"accountId":"account-example","accountName":"Workspace Exemplo","assinafyDocumentId":"document-example","estimate":{"documents":1,"totalCredits":0,"creditBalance":5,"documentBalance":10,"needsExtraDocument":false,"extraDocumentCost":0,"sufficient":true,"blockingReason":null},"additionalDocumentIds":["document-annex"]}
```

Submit the confirmed request to `POST /s/assinafy/send`. Preserve the attachment order and pair each additional ID with its corresponding attachment.

```json
{"recordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","source":{"type":"PDF","attachmentId":"96624b36-7c08-48cf-b021-f0f52ef02bce","additionalAttachmentIds":["ca1bbff2-eafe-48bd-85d8-1168ada7eb4c"]},"name":"Contrato","signers":[{"name":"Ana Exemplo","email":"ana@example.invalid","phone":null,"verificationMethod":"Email","notificationMethod":"Email","governmentId":null,"roleId":null,"embedded":true}],"message":null,"expiresAt":null,"sequential":false,"assinafyDocumentId":"document-example","additionalDocumentIds":["document-annex"],"accountId":"account-example","requestId":"550b5fca-a57a-44c9-bda2-712d119f748b","expectedTotalCredits":0,"expectedDocuments":1}
```

The app checks pending upload ownership, workspace, age, metadata and price before claiming one record per PDF. It sends once with the following provider body and `Idempotency-Key` equal to the primary request ID. The quote omits `max_total_credits`.

```json
{"name":"Contrato","message":null,"signers":[{"id":"signer-example","verification_method":"Email","notification_methods":["Email"],"embedded":true}],"documents":[{"id":"document-example","method":"virtual","signer_ids":["signer-example"],"expires_at":null},{"id":"document-annex","method":"virtual","signer_ids":["signer-example"],"expires_at":null}],"max_total_credits":0}
```

Success returns the first PDF summary in the format above. Each row stores its document ID and the shared `assinafyEnvelopeId`. Refresh each document to read its assignment, signers and files. A repeated request ID returns the existing primary summary. If the creation result cannot be confirmed, all claimed rows remain available for reconciliation.

On PDFs, templates and envelopes, optional `signers[].embedded` defaults to false. True requires Email or Whatsapp verification and an email, even for WhatsApp invitations. The normal invitation remains available. Only the boolean marker is retained from `signing_urls`. The latest notification can set `deliveryStatus` to `delivered` or `opened` or set `deliveryFailed` to true. These delivery indicators do not confirm a signature.

A signed-in member opens a fresh session with `POST /s/assinafy/documents/embed-session`.

```json
{"documentRecordId":"96624b36-7c08-48cf-b021-f0f52ef02bce"}
```

The route checks record access, the verified Twenty member email and workspace membership, the corresponding embedded signer on the current provider assignment and the registered Twenty server origin. It uses the API key for the same Assinafy account. No caller-supplied identity or origin is accepted. A successful response is transient.

```json
{"ok":true,"url":"https://crm.example.invalid/assinafy-sign.html#single-use-example","expiresAt":"2026-12-12T12:05:00Z"}
```

Open the link once within five minutes in a new tab. Before minting a session, the server checks that `GET /assinafy-sign.html` on the registered origin returns the HTML page with the version marker. The page clears its fragment and uses the Embed SDK to open the Assinafy iframe and verify its origin. Return to the panel and refresh the record after signing. An unavailable session returns the following response. Regular member, validation and record access errors can also apply.

```json
{"ok":false,"error":{"code":"EMBED_UNAVAILABLE","message":"A assinatura incorporada não está disponível para este membro."}}
```

## Contract management in Twenty

The document panel calls the authenticated member route `POST /s/assinafy/documents/contract` for a document with a confirmed send. The member must be able to read its Twenty record; mutations also require update permission. The account and document IDs come from that record, and one credential is used throughout the operation. Contract reads need `documents:read`; writes need `documents:write` and a plan that includes contract tracking. These scopes are already part of the app's OAuth grant.

Every request includes the Twenty record UUID. The four complete request shapes are:

```json
{"documentRecordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","action":"get"}
```

```json
{"documentRecordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","action":"set","updatedAt":null,"terms":{"status":"active","counterparty_name":"Empresa Exemplo","value":120000.5,"currency":"BRL","start_date":"2026-11-01","end_date":"2027-10-31","auto_renew":true,"renewal_term_months":12,"notice_period_days":30}}
```

```json
{"documentRecordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","action":"renew","updatedAt":"2026-10-28T12:00:00Z","term":1}
```

```json
{"documentRecordId":"0fda299f-860a-4dad-893a-84cb5bc74a51","action":"terminate","updatedAt":"2026-10-28T12:00:00Z","reason":"Contrato substituído por um novo acordo."}
```

For an existing contract, `set` sends the `updatedAt` returned by the preceding read; `null` is valid only while no contract exists. The app re-reads before every mutation and passes the same timestamp as `updated_at` to Assinafy. Renewal also sends the current `term`, advances by `renewal_term_months` (12 when unset), and preserves the value. New and editable root terms use `draft` or `active`; closed contracts cannot be edited, expired contracts can be renewed, and terminated contracts cannot be reopened. The termination reason stays in Assinafy's document activity. These operations change contract tracking and do not send signing notifications or cancel signatures.

Successful member responses use HTTP 200 and the app envelope. A root contract returns all of the following fields:

```json
{"ok":true,"contract":{"kind":"contract","status":"active","counterparty_name":"Empresa Exemplo","value":120000.5,"currency":"BRL","start_date":"2026-11-01","end_date":"2027-10-31","auto_renew":true,"renewal_term_months":12,"notice_period_days":30,"term":1,"updatedAt":"2026-10-28T12:00:00Z"}}
```

An amendment is read-only in Twenty and exposes only its own relationship, status and timestamps:

```json
{"ok":true,"contract":{"kind":"amendment","status":"pending","relationType":"amendment","appliedAt":null,"updatedAt":"2026-10-28T12:00:00Z"}}
```

No tracked terms returns `{"ok":true,"contract":null}`. Nullable root fields are `counterparty_name`, `value`, `currency`, `start_date`, `end_date`, `renewal_term_months` and `notice_period_days`. Root statuses are `draft`, `active`, `expired` and `terminated`; amendment statuses are `pending` and `applied`, with relationship types `amendment`, `renewal` and `termination`.

The sanitized result is mirrored in the application-writable `contractDetails` field. `contractStatus` stores `DRAFT`, `ACTIVE`, `EXPIRED`, `TERMINATED`, `AMENDMENT_PENDING` or `AMENDMENT_APPLIED`, and `contractSyncedAt` records the last sync attempt. Taxpayer IDs, owners, metadata, external references, other documents' names, amendment deltas and raw provider payloads are excluded. Contract fields are independent of signature status, signer data and signed files. A successful provider mutation remains successful if its local mirror write fails.

The periodic sync reads existing tracked contracts in `contractSyncedAt` order, including certificated documents and contracts older than the signature sync window. It alternates the contract and signature queues within the run's time budget. A failed read preserves the last known terms and advances the attempt timestamp; unavailable credentials also advance it so other contracts can sync. Initial terms are discovered by opening the panel or by a contract webhook. Webhooks accelerate these reads and are optional.

## OAuth requests and responses

The authorization redirect requests `response_type=code`, the exact registered redirect URI `<SERVER_URL>/auth/apps/callback`, all seven app scopes, a fresh `state`, and PKCE `code_challenge_method=S256`. Twenty owns this flow; server variables configure a confidential client. `offline_access` provides a rotating refresh token. Each grant covers one workspace.

Authorization-code exchange (form-encoded, symbolic secret values):

```text
grant_type=authorization_code&code=AUTH_CODE&redirect_uri=REGISTERED_REDIRECT_URI&client_id=CLIENT_ID&client_secret=CLIENT_SECRET&code_verifier=PKCE_VERIFIER
```

Refresh:

```text
grant_type=refresh_token&refresh_token=CURRENT_REFRESH_TOKEN&client_id=CLIENT_ID&client_secret=CLIENT_SECRET
```

Token response:

```json
{"access_token":"ACCESS_TOKEN","token_type":"Bearer","expires_in":3600,"scope":"documents:read documents:write templates:read templates:write account:read webhooks:write offline_access","refresh_token":"REPLACEMENT_REFRESH_TOKEN"}
```

Revocation:

```text
token=CURRENT_ACCESS_TOKEN&token_type_hint=access_token&client_id=CLIENT_ID&client_secret=CLIENT_SECRET
```

Revocation returns HTTP 200 without a resource payload. Invalid client authentication returns 401. Revoking an access token invalidates only that token. Revoking the current refresh token invalidates refresh and its associated access token; later refresh returns `invalid_grant`. Twenty exposes only the access token to this app, so users must remove the authorization in Assinafy Connected apps to end it completely. Twenty's generic revoke request omits the client credentials required by Assinafy, so the app uses its disconnect and uninstall hooks and declares no `revokeEndpoint`. On hosts that reserve the client secret for token exchange and refresh, the hook logs `CLIENT_SECRET_UNAVAILABLE` and makes no revocation request.

## Method contracts

The following request and response schemas list the complete payload fields published by Assinafy for these operations. JSON references resolve to the shared schemas later in this document. Schema absence of `required` is preserved; callers still validate IDs and fields they rely on. Provider fields not needed by the app, including signing URLs, are never copied wholesale into Twenty.

### `workspaces.list()`

`GET /v1/accounts`

No body. Returns `{ data: IWorkspaceListItem[], meta }`; OAuth must return exactly one workspace.

Responses:

```json
{
  "200": {
    "description": "The user's accounts",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/Account"
                  }
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `templates.list({ page, per_page, status })`

`GET /v1/accounts/{accountId}/templates`

No body. The SDK converts `per_page` to `per-page` and reads pagination headers into `meta`. The app sends `status=Ready` and reads at most four pages of 50 records.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/Search"
  },
  {
    "name": "status",
    "in": "query",
    "description": "Comma-separated statuses, as `status` spells them (the first letter's case is free), e.g. `Ready`; a status that does not exist answers `400`. A number is read as the status's number: `1` `Uploading`, `2` `Uploaded`, `3` `Processing`, `4` `Ready`, `5` `Failed` (another number matches none), and `0` `New` within a list (`0,4`); `0` alone, like an empty value, filters nothing.",
    "schema": {
      "type": "string",
      "example": "Ready"
    }
  },
  {
    "name": "tags",
    "in": "query",
    "description": "Comma-separated tag IDs; returns the templates having ALL listed tags, none when one is not a tag of the workspace.",
    "schema": {
      "type": "string"
    }
  },
  {
    "name": "sort",
    "in": "query",
    "description": "`name` or `updated_at`, ascending; prefix with `-` for descending (`-updated_at`, the default). Other values are ignored.",
    "schema": {
      "type": "string",
      "example": "-updated_at"
    }
  },
  {
    "$ref": "#/components/parameters/Page"
  },
  {
    "$ref": "#/components/parameters/PerPage"
  },
  {
    "name": "expand",
    "in": "query",
    "description": "`default_document_tags` adds them to each template; without it the list leaves them out.",
    "schema": {
      "type": "string",
      "enum": [
        "default_document_tags"
      ]
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "A page of templates",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/Template"
                  }
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "A `status` that does not exist; or a filter sent as a list or an object (such as `search[]=`), in `errors` (`Search must be a string.`).",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 400
                },
                "message": {
                  "type": "string",
                  "example": "TemplateStatus: the code 'Archived' does not exist."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "$ref": "#/components/responses/WorkspaceNotFound"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.upload({ buffer, fileName }, { name })`

`POST /v1/accounts/{accountId}/documents`

Multipart body: `file` contains the PDF bytes. The SDK applies the optional `name` as the file-part filename, adding `.pdf` when needed; it does not send a separate `name` form part. The app supplies `document.pdf` as the fallback filename and the reviewed document name as the upload option. Files larger than 25 MB or without `%PDF-` are rejected. Returns the unwrapped document.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/IdempotencyKey"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "multipart/form-data": {
      "schema": {
        "required": [
          "file"
        ],
        "properties": {
          "file": {
            "description": "The file to upload: PDF, DOC, DOCX or ODT.",
            "type": "string",
            "format": "binary"
          },
          "team_id": {
            "description": "Files the document under a team you belong to (owners: any team of the workspace); its members see it, as the team is set up. Left out, `null` or empty, no team: everyone in the workspace sees it, as before.",
            "type": "string"
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created document",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Document"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The workspace does not exist, or the document this `Idempotency-Key` created was deleted."
  },
  "409": {
    "$ref": "#/components/responses/IdempotencyKeyInUse"
  },
  "400": {
    "$ref": "#/components/responses/ValidationError"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "`team_id` names a team and the plan does not include Teams (`PlanRestricted`); or a role (a `read_only` member), a deactivated membership or an OAuth scope refuses it."
  },
  "415": {
    "description": "The file's content is not a PDF, DOC, DOCX or ODT.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 415
                },
                "message": {
                  "type": "string",
                  "example": "Unsupported file content: text/plain"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.details(documentId)`

`GET /v1/documents/{documentId}`

No request body. Document details include the assignment or null. Status sync requests `expand=envelope_id` to restore group membership after an interrupted send.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "expand",
    "in": "query",
    "description": "`envelope_id` adds the id of the envelope the document was sent in, `envelope` its id and name; each is `null` for a document sent on its own. Send both separated by a comma. Read by the workspace only; without it the document reads as it always has.",
    "required": false,
    "style": "form",
    "explode": false,
    "schema": {
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "envelope_id",
          "envelope"
        ]
      }
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The document",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Document"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "With a user's token or key, a deactivated membership, a role or an OAuth scope refuses it."
  },
  "400": {
    "$ref": "#/components/responses/SignerStepPending",
    "description": "The signer's step has not started yet (sequential signing), or a certificate or identity-check signer has not yet passed what this document asks before it is read, whether the access code is this document's or, outside an envelope, another document's of theirs: confirmed their data (`SignerDataUnconfirmed`), accepted the terms (`TermsNotAccepted`) or passed the identity check (`IdentityVerificationRequired`)."
  },
  "410": {
    "$ref": "#/components/responses/SignerAccessClosed",
    "description": "With a signer's access code: the code is closed."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.cancel(documentId)`

`PUT /v1/documents/{documentId}/cancel`

No body. Cancels a document in `pending_signature` or `pending_identity_review` without deleting its files, signers or history. It returns the cancelled document; the app needs only the successful status and then stores `CANCELLED`. The SDK validates the provider ID, preserves the OAuth challenge on errors and never retries this `PUT`. A 404 means the document is already gone. A 400 or 409 is re-synced before the app reports whether the state changed; `EnvelopeOpen` tells the member to cancel the envelope in Assinafy.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The cancelled document",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Document"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "The document is not out for signature or held for an identity review.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 400
                },
                "message": {
                  "type": "string",
                  "example": "Document must be on pending signature status."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "With a user's token or key, a deactivated membership, a role or an OAuth scope refuses it."
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "409": {
    "description": "The document belongs to an envelope that is still open (`EnvelopeOpen`), or every signer has signed it: it is being certificated or already is (`DocumentClosed`).",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 409
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "EnvelopeOpen",
                    "DocumentClosed"
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.delete(documentId, { unassigned_only: true })`

`DELETE /v1/documents/{documentId}`

No body. Returns void. This app uses deletion only for verified unsent draft cleanup; assigned documents use the cancellation endpoint above. The app checks account, assignment, status and Twenty references before requesting `?unassigned_only=true`. A concurrent assignment prevents deletion and returns HTTP 409 `DocumentAssigned`. Discard reports `INVALID_STATE`. The purge drops that entry without counting it as deleted. The app never falls back to an unconditional delete. Member discard only calls this method after the upload reaches 24 hours; earlier discards succeed while retaining the pending entry for the background purge. Member sends accept uploads younger than 23 hours, leaving one hour before deletion can start. Workflow cleanup of its own definite failed-send upload may delete immediately. Background cleanup requires an API key or shared connection; a personal-only upload can instead be discarded by its member after the TTL while tracked, or removed manually in Assinafy.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "unassigned_only",
    "in": "query",
    "description": "`true` deletes the document only if it has no assignment, and never cancels one. A scheduled send that hasn't run yet is not an assignment: the document is deleted, and the send fails when it runs, as without the parameter. Absent or `false`: deleted as described above. `1`, `yes` and `on` read as `true`, `0`, `no` and `off` as `false`; any other value, an empty one included, answers `400`.",
    "required": false,
    "schema": {
      "type": "boolean"
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "Document deleted",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {},
                  "example": [],
                  "maxItems": 0
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "409": {
    "description": "The document belongs to an envelope that is still open (`EnvelopeOpen`), or, with `unassigned_only=true`, has an assignment (`DocumentAssigned`).",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 409
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "EnvelopeOpen",
                    "DocumentAssigned"
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "The document is certificated, it is waiting for its certificate or being certificated, it is still being uploaded or processed, or `unassigned_only` is neither `true` nor `false`.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 400
                },
                "message": {
                  "type": "string",
                  "example": "Cannot delete a document with status: 'uploaded'."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "With a user's token or key, a deactivated membership, a role or an OAuth scope refuses it."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.download(documentId, artifact)`

`GET /v1/documents/{documentId}/download/{artifactName}`

No body. Returns a Buffer of PDF bytes, not a JSON envelope. The app requests `certificated` and, when listed, `pades`; it never fetches provider-supplied signing links.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "artifactName",
    "in": "path",
    "description": "Artifact type.",
    "required": true,
    "schema": {
      "type": "string",
      "enum": [
        "original",
        "certificated",
        "certificate-page",
        "pades",
        "bundle"
      ]
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The artifact binary: a PDF, or a zip for `bundle`",
    "content": {
      "application/pdf": {
        "schema": {
          "type": "string",
          "format": "binary"
        }
      },
      "application/zip": {
        "schema": {
          "type": "string",
          "format": "binary"
        }
      }
    }
  },
  "403": {
    "description": "A signer access code asked for an artifact other than `original`; or, with a user's token or key, a deactivated membership, a role or an OAuth scope refuses it.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 403
                },
                "message": {
                  "type": "string",
                  "example": "The signed document is sent to the signer by e-mail or WhatsApp."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The document does not exist, the artifact is not available, or its file is not in storage."
  },
  "410": {
    "$ref": "#/components/responses/SignerAccessClosed",
    "description": "The signer access code is closed: the signer finished (for a document of an envelope, every document of it they are on) more than 30 minutes ago."
  },
  "400": {
    "$ref": "#/components/responses/SignerStepPending",
    "description": "The signer's step has not started yet (sequential signing), or a certificate or identity-check signer has not yet passed what this document asks before it is read, whether the access code is this document's or, outside an envelope, another document's of theirs: confirmed their data (`SignerDataUnconfirmed`), accepted the terms (`TermsNotAccepted`) or passed the identity check (`IdentityVerificationRequired`)."
  },
  "206": {
    "description": "The part of the file a `Range` header asked for.",
    "headers": {
      "Content-Range": {
        "description": "`bytes {from}-{to}/{size}`; `bytes */{size}` with the 416.",
        "schema": {
          "type": "string"
        }
      }
    },
    "content": {
      "application/pdf": {
        "schema": {
          "type": "string",
          "format": "binary"
        }
      },
      "application/zip": {
        "schema": {
          "type": "string",
          "format": "binary"
        }
      }
    }
  },
  "416": {
    "description": "The `Range` header names no part of the file.",
    "headers": {
      "Content-Range": {
        "description": "`bytes {from}-{to}/{size}`; `bytes */{size}` with the 416.",
        "schema": {
          "type": "string"
        }
      }
    },
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 416
                }
              }
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `signers.create(payload)`

`POST /v1/accounts/{accountId}/signers`

Returns the unwrapped signer. An existing email can return the existing signer unchanged; the app then updates changed values.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/IdempotencyKey"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "required": [
          "full_name"
        ],
        "properties": {
          "full_name": {
            "type": "string",
            "maxLength": 255,
            "example": "John Dove"
          },
          "email": {
            "type": [
              "string",
              "null"
            ],
            "format": "email",
            "maxLength": 254,
            "example": "ana@example.invalid"
          },
          "whatsapp_phone_number": {
            "description": "E.164; normalized on save. A number written with `+` is read with the country code it names first, and as Brazilian if it isn't valid there; one without `+` is read as a Brazilian area code and number first.",
            "type": [
              "string",
              "null"
            ],
            "maxLength": 255,
            "example": "+5548999990000"
          },
          "government_id": {
            "description": "Signer's CPF (11 digits) or CNPJ (14 characters; may be alphanumeric). Formatting is accepted and the value is normalized on save, up to 20 characters without it. Required before the signer can use a verification method that identifies them by CPF.",
            "type": [
              "string",
              "null"
            ],
            "example": "390.533.447-05"
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created signer",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Signer"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The workspace does not exist, or the contact this `Idempotency-Key` created was deleted."
  },
  "409": {
    "$ref": "#/components/responses/IdempotencyKeyInUse"
  },
  "400": {
    "$ref": "#/components/responses/ValidationError"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```


SDK lookup before creation:

`GET /v1/accounts/{accountId}/signers?search=<email>`

`signers.create` uses `findByEmail` before the POST and after a duplicate response. The SDK searches pages of 50 until it finds an exact case-insensitive email match or reaches the end. The query is a substring search on the server; only an exact match is reused.

Lookup parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "search",
    "in": "query",
    "description": "Filter by full_name or email.",
    "schema": {
      "type": "string"
    }
  },
  {
    "$ref": "#/components/parameters/Page"
  },
  {
    "$ref": "#/components/parameters/PerPage"
  }
]
```

Lookup responses:

```json
{
  "200": {
    "description": "A page of signers",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/Signer"
                  }
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ValidationError",
    "description": "A filter sent as a list or an object (such as `search[]=`), in `errors` (`Search must be a string.`)."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "$ref": "#/components/responses/WorkspaceNotFound"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `signers.update(signerId, patch)`

`PUT /v1/accounts/{accountId}/signers/{signerId}`

Returns the unwrapped signer. The app changes full_name, a WhatsApp invitation phone, and government_id for certificate or biometric verification; it never changes email. Channel changes can invalidate earlier links and codes; verified in-flight channels cannot be changed.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "signerId",
    "in": "path",
    "description": "The signer ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "properties": {
          "full_name": {
            "type": "string",
            "maxLength": 255,
            "example": "John Dove"
          },
          "email": {
            "description": "Can't be changed or cleared while the signer has verified it on an in-flight document, or on a document of an envelope while another of their documents of it is in flight (`400`).",
            "type": [
              "string",
              "null"
            ],
            "format": "email",
            "maxLength": 254,
            "example": "ana@example.invalid"
          },
          "whatsapp_phone_number": {
            "description": "E.164; normalized on save, and compared after normalizing, so the same number in another format is not a change. A number written with `+` is read with the country code it names first, and as Brazilian if it isn't valid there; one without `+` is read as a Brazilian area code and number first. Can't be changed or cleared while the signer has verified it on an in-flight document, or on a document of an envelope while another of their documents of it is in flight (`400`).",
            "type": [
              "string",
              "null"
            ],
            "maxLength": 255,
            "example": "+5548999990000"
          },
          "government_id": {
            "description": "Signer's CPF (11 digits) or CNPJ (14 characters; may be alphanumeric). Formatting is accepted and the value is normalized on save.",
            "type": [
              "string",
              "null"
            ],
            "example": "390.533.447-05"
          },
          "cancel_previous_links": {
            "description": "`true`: when the request changes `email` or `whatsapp_phone_number`, the signing links already sent through that channel that open the document without a code to type (`DigitalCertificate` and `IdDocumentFaceMatchBasic` verification) stop working and are replaced, and the new address or number counts as the one invited: its user finds the request in their own list (a confirmed e-mail only), and the signed copy goes there. Nothing is sent: use the resend endpoint to deliver the new ones. A signer who has signed keeps their link; in an envelope, once they have signed all its documents. `false`, `null` or left out, those links keep working; anything else answers `400`, and so does `true` when the request clears the address or number instead of replacing it.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The updated signer",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Signer"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/BadRequest",
    "description": "A field is invalid (with `errors`, e.g. `Full Name cannot be blank.`), `cancel_previous_links` is not `true`, `false` or `null`, or is `true` while the request clears the e-mail or WhatsApp number, or the change would replace an e-mail or WhatsApp number the signer has verified on an active document, or another save of the same e-mail or number is still running (`Error create or update signer. Please try again.`)."
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "With a user's token or key, a deactivated membership, a role or an OAuth scope refuses it."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `assignments.estimateCost(documentId, payload)`

`POST /v1/documents/{documentId}/assignments/estimate-cost`

Returns an unwrapped cost estimate. The app sends `method: virtual`, verification/notification methods and optional contiguous `step` values starting at 1. Steps match the send payload whenever sequential signing is selected or any signer uses a digital certificate. No contact data is sent, and no signer or invitation is created.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "required": [
          "signers"
        ],
        "properties": {
          "allow_handoff": {
            "description": "Paid plans only. A verified Email or Whatsapp signer can transfer each document once, without further approval; whoever receives it can't transfer it again. The original channels apply, at the prices in effect when it is transferred.",
            "type": [
              "boolean",
              "null"
            ],
            "default": false
          },
          "approvers": {
            "description": "Paid plans only. Distinct workspace contacts who review before the first signing step. Everyone must approve. A rejection stops the document. At least one signer, with its `id` in `signers`, remains required, with `collect` too.",
            "type": "array",
            "items": {
              "required": [
                "id"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "verification_method": {
                  "type": "string",
                  "default": "Email",
                  "enum": [
                    "Email",
                    "Whatsapp"
                  ]
                }
              },
              "type": "object"
            }
          },
          "hide_signers": {
            "description": "Checked as on **Create assignment**: `403` on the free plan, `400` with a `DigitalCertificate` signer or for anything but a boolean or `null`. It doesn't change the price.",
            "type": [
              "boolean",
              "null"
            ]
          },
          "hide_signer_count": {
            "description": "Checked as on **Create assignment**: `400` without `hide_signers: true`, or for anything but a boolean or `null`. It doesn't change the price.",
            "type": [
              "boolean",
              "null"
            ]
          },
          "method": {
            "description": "Send the method you will create the assignment with. Defaults to `virtual`, as on Create assignment. With `collect`, a `DigitalCertificate` signer returns `400`, because certificate signing works only on `virtual` assignments.",
            "type": "string",
            "enum": [
              "virtual",
              "collect"
            ],
            "example": "virtual"
          },
          "signers": {
            "description": "Required with either method (`signer_ids` is not read here), one entry per signer to price; each entry may be `{}` to default to Email. With `approvers`, at least one entry needs its `id`.",
            "type": "array",
            "items": {
              "properties": {
                "verification_method": {
                  "description": "Verification method to price. `Whatsapp` forces the WhatsApp notification, so it prices at 0.45 credits per signer; `DigitalCertificate` adds the per-signer signature cost on top of its notification, and with `method: collect` returns `400` (certificate signers sign only virtual assignments). `IdDocumentFaceMatchBasic` requires its account feature, requires the signer to have a valid CPF in `government_id`, and is charged your plan's per-signer verification price on top of its notification.",
                  "type": "string",
                  "enum": [
                    "Email",
                    "Whatsapp",
                    "DigitalCertificate",
                    "IdDocumentFaceMatchBasic"
                  ],
                  "example": "Whatsapp"
                },
                "sign_as": {
                  "description": "Checked as **Create assignment** checks it (`400` for anything else); `null` or left out reads as `Sign`. It changes the price only for a contact listed twice: two entries that each give their `sign_as` (`Sign` and `Witness`, say) are one contact in two capacities, priced once (see `id`), while an entry that leaves it out beside one that gives it prices two signers.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "Sign",
                    "Approve",
                    "Acknowledge",
                    "Party",
                    "Witness",
                    "Intervening",
                    "Receipt",
                    "IssuerEndorserGuarantor",
                    "IssuerEndorserGuarantorSurety",
                    "Surety",
                    "PartySurety",
                    "JointDebtor",
                    "PartyJointDebtor",
                    "ContractingParty",
                    "ContractedParty",
                    "Landlord",
                    "Tenant",
                    "Buyer",
                    "Seller",
                    "AttorneyInFact",
                    "LegalRepresentative",
                    "Employer",
                    "Employee",
                    null
                  ]
                },
                "step": {
                  "description": "The signing order, as on **Create assignment**: a `DigitalCertificate` signer must be alone in its step (`400` otherwise). It doesn't change the price.",
                  "type": "integer",
                  "minimum": 1,
                  "example": 1
                },
                "embedded": {
                  "description": "Embedded signing, as on **Create assignment**: refused without the Embed plan feature (`403 PlanRestricted`) or with a verification method it doesn't support (`400`, as **Create assignment** lists them). It doesn't change the price.",
                  "type": "boolean",
                  "example": false
                },
                "id": {
                  "description": "Optional here. A contact listed twice, once per capacity, as **Create assignment** takes them (the contact's id written exactly as it is, each entry with its own `sign_as`), is priced once, as it is charged once. Their two entries must then give the same `verification_method` and `notification_methods`, and the same `step` and `embedded`, read as **Create assignment** reads them (`400` otherwise). With `collect`, each of their fields must then name one of their two capacities, and each capacity needs a field, as **Create assignment** requires (`400` otherwise, also for a field whose `signer_id` is neither text nor a number); no other signer's fields are checked, as before. That is about capacities: every field's `display_settings`, `field_name` and `field_required` are checked, as the `400` says.",
                  "type": "string",
                  "example": "615605f50e968054a5b7c9b8"
                },
                "notification_methods": {
                  "description": "The notification channel to price — exactly one per signer, subject to the same pairing rules as **Create assignment**. `Whatsapp` costs 0.45 credits per signer. Omit it to have it inferred from `verification_method`.",
                  "type": "array",
                  "items": {
                    "type": "string",
                    "enum": [
                      "Email",
                      "Whatsapp"
                    ]
                  },
                  "maxItems": 1
                }
              },
              "type": "object"
            },
            "minItems": 1
          },
          "entries": {
            "description": "The placements you will create a `collect` assignment with, as **Create assignment** takes them. Needed here only when a contact is listed twice, once per capacity (see `signers[].id`); otherwise optional: they don't change the price, and only what `400` names is checked.",
            "type": "array",
            "items": {
              "properties": {
                "page_id": {
                  "type": "string"
                },
                "fields": {
                  "type": "array",
                  "items": {
                    "properties": {
                      "signer_id": {
                        "type": "string"
                      },
                      "field_id": {
                        "type": "string"
                      },
                      "display_settings": {
                        "$ref": "#/components/schemas/DisplaySettings"
                      },
                      "field_name": {
                        "type": [
                          "string",
                          "null"
                        ],
                        "maxLength": 255
                      },
                      "field_required": {
                        "type": [
                          "boolean",
                          "null"
                        ]
                      },
                      "sign_as": {
                        "description": "The capacity this field is for, when its signer is listed twice.",
                        "type": "string"
                      }
                    },
                    "type": "object"
                  }
                }
              },
              "type": "object"
            }
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "Cost estimate and balances",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/CostEstimate"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/BadRequest",
    "description": "The body cannot make an assignment: the same checks of signers and methods as creating it, though not that the steps run from 1 with no gaps (and, for a contact listed twice, once per capacity, of their fields with `collect`), with `collect` each field's `display_settings` text as creating it checks it (`Give display_settings as an object.`), its box and font size, and its `field_name` and `field_required`, and the document must be able to take one (e.g. `At least one signer is required.`)."
  },
  "403": {
    "description": "The free workspace exceeds its signer limit (`FreePlanSignerLimit`), the plan lacks a verification or notification method sent, embedded signing, `approvers` or `allow_handoff` (`PlanRestricted`), or an OAuth app's token lacks `documents:write` (`InsufficientScope`); also a deactivated membership (`InactiveWorkspaceMember`) or a role.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 403
                },
                "message": {
                  "type": "string",
                  "example": "WhatsApp notification is not available for your current plan."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "PlanRestricted",
                    "FreePlanSignerLimit",
                    "InsufficientScope",
                    "InactiveWorkspaceMember"
                  ],
                  "example": "PlanRestricted"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "description": "The document is not found: not in the workspace, or of a team the member does not see.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                },
                "message": {
                  "type": "string",
                  "example": "Document not found."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `assignments.create(documentId, payload, { idempotencyKey })`

`POST /v1/documents/{documentId}/assignments`

Billable. Returns the unwrapped assignment. Called once, after a unique SENDING record is created and the estimate is checked again. Never retried.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "Idempotency-Key",
    "in": "header",
    "description": "Any text, case-sensitive and new for each assignment you mean to create (a UUID, say). Retrying with the same key after a lost response answers the assignment the first request created, as it stands now, and sends and charges nothing, whatever the body says. An `account_id` in the body, if you send one, must be the document's workspace: another one answers `404`, or `403` if you aren't a member of it, with or without a key (an OAuth token uses its own workspace and ignores it). A key belongs to its document and doesn't expire; another key is a second assignment, refused as without one. An OAuth token without `documents:read` can't read the assignment back: its key is ignored. `409` with code `IdempotencyKeyInUse` if the first request is still running after 5 seconds: try again. An empty value counts as no key.",
    "required": false,
    "schema": {
      "type": "string",
      "example": "0f8fad5b-d9cb-469f-a165-70867728950e"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "properties": {
          "allow_handoff": {
            "description": "Paid plans only. A verified Email or Whatsapp signer can transfer each document once, without further approval; whoever receives it can't transfer it again. The original channels apply, at the prices in effect when it is transferred.",
            "type": [
              "boolean",
              "null"
            ],
            "default": false
          },
          "approvers": {
            "description": "Paid plans only. Distinct workspace contacts who review before the first signing step. Everyone must approve. A rejection stops the document. At least one signer, with its `id` in `signers`, remains required, with `collect` too.",
            "type": "array",
            "items": {
              "required": [
                "id"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "verification_method": {
                  "type": "string",
                  "default": "Email",
                  "enum": [
                    "Email",
                    "Whatsapp"
                  ]
                }
              },
              "type": "object"
            }
          },
          "method": {
            "description": "`virtual` (the default) signs without input fields; `collect` places input fields on pages. Signers with `DigitalCertificate` verification need `virtual` (`collect` returns `400`).",
            "type": "string",
            "enum": [
              "virtual",
              "collect"
            ],
            "example": "virtual"
          },
          "signers": {
            "description": "Required for `virtual`, with at least one signer. For `collect` it may be left out: the signers are the ones on the placed fields, and one listed here, to set its methods, step, capacity or `embedded`, must own a field (`400` otherwise). `signer_ids` may stand in for it with `virtual`.",
            "type": "array",
            "items": {
              "required": [
                "id"
              ],
              "properties": {
                "id": {
                  "description": "The contact's id. A contact listed twice answers `400`, also when the second id differs only in letter case or a trailing space. One exception: a contact who signs in two capacities (a partner signing for two companies) is listed twice, once per capacity: under their id written exactly as the contact's id, each entry with its own `sign_as` given (one of the codes, the two different) and the same `verification_method`, `notification_methods`, `step` and `embedded` (`400` otherwise), and no other entry naming them. They are invited, charged and verified once and sign once: that signature fills both capacities. The answer's `signers` lists them once and, with `virtual`, its `items` has one item for each capacity; the certificate page shows a row for each, and **Get signer capacities** reads each back. With `collect`, each of their fields names its capacity with `sign_as`. Any other repetition answers as above.",
                  "type": "string",
                  "example": "615605f50e968054a5b7c9b8"
                },
                "verification_method": {
                  "description": "How the signer's identity is verified before signing. `Email` (default) sends a one-time code to the signer's email; `Whatsapp` sends the code over WhatsApp — the verification itself is not billed, but it requires the WhatsApp notification channel, so the signer costs 0.45 credits (available only on paid subscriptions); `DigitalCertificate` has the signer sign with their own ICP-Brasil certificate (A1/A3) — it requires the Digital Certificate feature, the signer must have a CPF or CNPJ in `government_id`, must be alone in its signing step, needs `method: virtual` (a `collect` assignment with a `DigitalCertificate` signer returns `400`), and is charged 0.45 credits per signer. A CPF requires that person's certificate (an e-CPF, or an e-CNPJ naming them as legal representative); a CNPJ requires an e-CNPJ for that company, from any of its representatives. `IdDocumentFaceMatchBasic` verifies the signer from a photo of their government ID, a photo of them holding it and a liveness check — it requires the ID Document + Face Match feature, the signer must have a valid CPF in `government_id`, and is charged a per-signer fee. Left out, it is inferred from `notification_methods`, or `Email` when neither is sent.",
                  "type": "string",
                  "enum": [
                    "Email",
                    "Whatsapp",
                    "DigitalCertificate",
                    "IdDocumentFaceMatchBasic"
                  ],
                  "example": "Email"
                },
                "notification_methods": {
                  "description": "How the signer is told a signature is being requested. **Exactly one method per signer** — the array shape is historical, and sending two returns `400`. The method must also be compatible with `verification_method`: `Email` verification takes `Email`, `Whatsapp` verification takes `Whatsapp`, and `DigitalCertificate` and `IdDocumentFaceMatchBasic` take either. WhatsApp incurs an additional cost and is available only on paid subscriptions. Omit it, or send an empty array, to have it inferred from `verification_method`, or `{\"Email\"}` when neither is sent. See **Verification & Notification Methods** for the full pairing table.",
                  "type": "array",
                  "items": {
                    "type": "string",
                    "enum": [
                      "Email",
                      "Whatsapp"
                    ]
                  },
                  "maxItems": 1,
                  "example": [
                    "Email"
                  ]
                },
                "embedded": {
                  "description": "Mark this signer as embedded: they sign inside an iframe in your application through a short-lived embed session, and your backend gets no signing link for them (`signing_urls` returns `url: null, embedded: true`). They still receive the normal invitation with their code, and can also sign from it. Requires the Embed plan feature (`403 PlanRestricted` otherwise); not with `DigitalCertificate` or `IdDocumentFaceMatchBasic` verification (`400`). Defaults to `false`.",
                  "type": "boolean",
                  "example": false
                },
                "step": {
                  "type": "integer",
                  "minimum": 1,
                  "example": 1
                },
                "sign_as": {
                  "description": "The capacity the signer signs in (\"assinar como\"): a party, a witness, a guarantor… `Sign`, plain signing, when left out or `null`. Any other value prints on the signer's row of the certificate page as the sender's statement (for `Witness`, \"Indicado pelo remetente como testemunha\"); neither the invitation nor the signing page shows it. Fixed once the assignment is created and read back with **Get signer capacities**; no other answer or webhook carries it, except the `signer_handoff` and `signer_replaced` webhooks and their entries in the document's activities. Matched exactly; anything else, or two values for one signer, answers `400`, unless the signer is listed twice, once per value, as `id` says.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "Sign",
                    "Approve",
                    "Acknowledge",
                    "Party",
                    "Witness",
                    "Intervening",
                    "Receipt",
                    "IssuerEndorserGuarantor",
                    "IssuerEndorserGuarantorSurety",
                    "Surety",
                    "PartySurety",
                    "JointDebtor",
                    "PartyJointDebtor",
                    "ContractingParty",
                    "ContractedParty",
                    "Landlord",
                    "Tenant",
                    "Buyer",
                    "Seller",
                    "AttorneyInFact",
                    "LegalRepresentative",
                    "Employer",
                    "Employee",
                    null
                  ],
                  "example": "Witness"
                }
              },
              "type": "object"
            }
          },
          "signer_ids": {
            "description": "For `virtual`, the contacts' ids alone, when `signers` is left out or empty: each is invited and verified by e-mail, all at the same step. `signerIds` is read the same way.",
            "type": "array",
            "items": {
              "type": "string"
            },
            "example": [
              "615605f50e968054a5b7c9b8"
            ]
          },
          "entries": {
            "description": "Required for `collect`: field placements per page, at least one field in all (`400` otherwise). In `collect`, every signer listed in `signers` must appear once (a contact listed twice, once per capacity, as `signers[].id` says) and own at least one field here; otherwise `400`. `pageId`, `signerId`, `fieldId` and `displaySettings` are read the same way.",
            "type": "array",
            "items": {
              "required": [
                "page_id",
                "fields"
              ],
              "properties": {
                "page_id": {
                  "type": "string"
                },
                "fields": {
                  "type": "array",
                  "items": {
                    "required": [
                      "signer_id",
                      "field_id",
                      "display_settings"
                    ],
                    "properties": {
                      "signer_id": {
                        "type": "string"
                      },
                      "field_id": {
                        "type": "string"
                      },
                      "display_settings": {
                        "$ref": "#/components/schemas/DisplaySettings"
                      },
                      "field_name": {
                        "description": "The field's name on this document, shown to the signer in place of its definition's, which stays as it is. Its definition's when left out, `null` or blank. Not text, longer than 255 characters (an emoji counts as about 13) or with HTML, `400`. Not used for a `signature`, `initial` or `signatureDate` field.",
                        "type": [
                          "string",
                          "null"
                        ],
                        "maxLength": 255,
                        "example": "Cargo na empresa"
                      },
                      "field_required": {
                        "description": "Whether this document needs the field's value, in place of its definition's `is_required`, which stays as it is: `false`, the signer may leave it empty; `true`, they must fill it. Its definition's when left out or `null`; anything else, `400`. Not used for a `signature`, `initial` or `signatureDate` field, always required.",
                        "type": [
                          "boolean",
                          "null"
                        ],
                        "example": false
                      },
                      "sign_as": {
                        "description": "For a contact listed in `signers` twice, once per capacity, the capacity this field is for: required on each of their fields, one of the two `sign_as` they are listed with, and each of those capacities needs at least one field (`400` otherwise). Ignored for any other signer.",
                        "type": "string",
                        "enum": [
                          "Sign",
                          "Approve",
                          "Acknowledge",
                          "Party",
                          "Witness",
                          "Intervening",
                          "Receipt",
                          "IssuerEndorserGuarantor",
                          "IssuerEndorserGuarantorSurety",
                          "Surety",
                          "PartySurety",
                          "JointDebtor",
                          "PartyJointDebtor",
                          "ContractingParty",
                          "ContractedParty",
                          "Landlord",
                          "Tenant",
                          "Buyer",
                          "Seller",
                          "AttorneyInFact",
                          "LegalRepresentative",
                          "Employer",
                          "Employee"
                        ],
                        "example": "LegalRepresentative"
                      }
                    },
                    "type": "object"
                  }
                }
              },
              "type": "object"
            }
          },
          "message": {
            "description": "Text included in the invitation, by e-mail or WhatsApp.",
            "type": "string"
          },
          "expires_at": {
            "description": "An ISO 8601 date-time or date, or a Unix time; `null`, the number `0`, an empty string or left out, no expiration. Must be at least one hour in the future and no later than 2106-02-07T06:28:15Z. A UTC offset in the value is honored (`2026-12-31T23:59:59-03:00` is `2027-01-01T02:59:59Z`); a value without one is read as UTC, and a date alone (`2026-12-31`) means 23:59 UTC that day. A number, or text that is one, is Unix time in seconds; a value that can't be read as a date, an impossible one such as `2030-02-30` included, answers `400`.",
            "oneOf": [
              {
                "type": "string"
              },
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "copy_receiver_ids": {
            "description": "IDs of the workspace contacts selected to receive a copy of the signed document. A copy recipient without an email address is accepted by ID but receives no copy by email. An empty or unknown ID answers `400`.",
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "reminder": {
            "description": "Automatic reminders by e-mail to each signer who hasn't signed: `daily` or `weekly`, counted from the invitation or the last reminder, manual or automatic, up to 5 per signer. They go out on weekdays from 9h to 18h, São Paulo time, only to signers whose notification methods include `Email` and who have an e-mail address (an invitation that lists no notification method, as older ones may, counts as `Email`), and are charged as a manual e-mail reminder (one the balance can't pay is skipped, and tried again the next hour). Not on the free plan: `403` with code `PlanRestricted`, and a workspace that moves to it sends none. They stop when the signer signs or stops them from the link each one carries (**Stop automatic reminders**), when the document closes or its deadline passes, and while the last e-mail of their request bounced for good or was reported as spam (a later e-mail sent, as a manual reminder to a corrected address, lets them go on). Each records `signature_requested` and `signature_reminder_sent`, with the document as the subject. Left out or `null`, none; anything else answers `400`. Set on creation only.",
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "daily",
              "weekly",
              null
            ],
            "example": "weekly"
          },
          "require_scroll_to_end": {
            "description": "`true`: each signer must scroll the document to its end on the signing page before signing. The page holds its signing action until then and signs with `?scrolled_to_end=true`, its statement that the signer did; every signing route, signing several documents at once and with a digital certificate included, refuses this document's signature without it, with `400` and code `ScrollToEndRequired`. The signer's row of the certificate page reads \"O signatário declarou ter percorrido o documento até o fim\": the page's statement, not a proof. `false`, `null` or left out, signing as before; anything but a JSON boolean (text such as `\"true\"` included) answers `400`. Set on creation only; the signing page reads it with `GET /v1/sign?expand=require_scroll_to_end`.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "require_signature_image": {
            "description": "`true`: a signer signs only once they have a signature image (`POST /v1/signature`). Without one, **Sign assignment items** and **Sign multiple documents** refuse this document's signature with `400` and code `SignatureMissing`. An image the signer created for an earlier document counts. It matters for `method: virtual`, which otherwise signs without an image and leaves it out of the certificate page; `collect` always needs one. A `DigitalCertificate` signer draws none and signs as before. `false`, `null` or left out, signing as before; anything else answers `400`. Set on creation only.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "hide_signers": {
            "description": "Paid plans only (`403`, `PlanRestricted`). `true`: the signers are hidden from each other. In the answers a signer's code reads, and in the messages they get, no other signer, approver or copy receiver is named; the number of signers stays, unless `hide_signer_count`. Who sent the document is still named, also when they sign it. Each signer's certified copy shows their own fields, their own signature and their own events, and how many others signed (unless `hide_signer_count`). You, the approvers and the copy receivers get the whole document, and the people who follow it are told who declined, also a signer who is one of them: each message and link gives what its role gets. Not with a `DigitalCertificate` signer (`400`), whose signature stays in the one file every signer adds theirs to. The document's own text is not changed: a name written in it is read by all. The assignment then answers `hide_signers: true`; without it, the key is left out. `false`, `null` or left out, as before; anything else answers `400`. Set on creation only.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "hide_signer_count": {
            "description": "Only with `hide_signers: true` (`400` otherwise). `true`: the signers are not told how many they are either. Each signer's certified copy leaves out the number of parties, a signer's code reads a `summary` that counts only them and a `step` of 1, and the public **Verify a signed document** answers `signer_count` and `completed_count` `null`, for everyone. You still read the number in the document. The assignment then answers `hide_signer_count: true`; without it, the key is left out. `false`, `null` or left out: the number is given. Set on creation only.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "max_total_credits": {
            "description": "Optional ceiling on what this request may spend (`null` or left out, none): refused with `409` and code `CreditCeilingExceeded`, nothing charged, when its `total_credits` is above this. Send the `total_credits` of the last estimate. A value that is not a number of credits, zero or more, answers `400`; numeric text counts, as a form-encoded body sends it.",
            "type": [
              "number",
              "null"
            ],
            "minimum": 0,
            "example": 1.5
          }
        },
        "type": "object"
      },
      "examples": {
        "virtual_full": {
          "$ref": "#/components/examples/AssignmentCreateVirtualFull"
        },
        "collect_full": {
          "$ref": "#/components/examples/AssignmentCreateCollectFull"
        },
        "virtual": {
          "$ref": "#/components/examples/AssignmentCreateVirtual"
        },
        "collect": {
          "$ref": "#/components/examples/AssignmentCreateCollect"
        },
        "virtual_two_capacities": {
          "$ref": "#/components/examples/AssignmentCreateVirtualTwoCapacities"
        },
        "collect_two_capacities": {
          "$ref": "#/components/examples/AssignmentCreateCollectTwoCapacities"
        }
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created assignment",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Assignment"
                }
              },
              "type": "object"
            }
          ]
        },
        "examples": {
          "virtual": {
            "$ref": "#/components/examples/AssignmentCreatedVirtual"
          },
          "collect": {
            "$ref": "#/components/examples/AssignmentCreatedCollect"
          }
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/BadRequest",
    "description": "The body cannot make an assignment: a signer, copy receiver, method, step, page, field, expiration or reminder is missing or invalid, `message` is not text (`Message must be a string.`) or is over 65,535 bytes as stored, a `page_id` or `field_id` is a list or an object (`The field_id must be a single value.`), a `display_settings` is text that holds no JSON object (`Give display_settings as an object.`) or gives its box or font size as neither a number nor text starting with one (`Give left of display_settings as a number.`), a `field_name` or `field_required` can't be kept, `require_scroll_to_end` is not a JSON boolean, `require_signature_image` is not `true`, `false` or `null`, the document is not ready or already has one, or the workspace lacks the documents (`InsufficientDocuments`) or credits (`InsufficientCredits`) it needs (e.g. `At least one signer is required.`)."
  },
  "409": {
    "description": "The request costs more than `max_total_credits` (`CreditCeilingExceeded`), or another request with this `Idempotency-Key` is still running (`IdempotencyKeyInUse`).",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "$ref": "#/components/schemas/SendConflict"
            }
          ]
        }
      }
    }
  },
  "429": {
    "description": "On the free plan, the invitations don't fit the daily signer email limit now (`FreePlanEmailLimit`, with `Retry-After` giving the seconds until they do), or they are more than the whole daily limit (`FreePlanEmailLimitExceeded`): send to fewer signers at a time, or offer the upgrade. Nothing is kept or charged.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                },
                "message": {
                  "type": "string",
                  "example": "The free plan has reached its daily signer email limit. Try again in 3 hours."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "FreePlanEmailLimit",
                    "FreePlanEmailLimitExceeded"
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 429,
          "data": null,
          "message": "The free plan has reached its daily signer email limit. Try again in 3 hours.",
          "code": "FreePlanEmailLimit"
        }
      }
    }
  },
  "403": {
    "description": "The free workspace exceeds its signer limit (`FreePlanSignerLimit`), the plan lacks a verification or notification method sent, embedded signing, automatic reminders, `approvers` or `allow_handoff` (`PlanRestricted`), or an OAuth app's token lacks `documents:write` (`InsufficientScope`); also a deactivated membership (`InactiveWorkspaceMember`), a workspace scheduled for deletion, or a role.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 403
                },
                "message": {
                  "type": "string",
                  "example": "WhatsApp notification is not available for your current plan."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "PlanRestricted",
                    "FreePlanSignerLimit",
                    "InsufficientScope",
                    "InactiveWorkspaceMember"
                  ],
                  "example": "PlanRestricted"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "description": "The document is not found: not in the workspace, or of a team the member does not see.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                },
                "message": {
                  "type": "string",
                  "example": "Document not found."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "503": {
    "description": "On the free plan, the daily signer email limit could not be checked just now. Nothing is kept or charged; try again in a moment.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 503
                },
                "message": {
                  "type": "string",
                  "example": "Could not reserve email sending capacity. Try again in a moment."
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 503,
          "data": null,
          "message": "Could not reserve email sending capacity. Try again in a moment."
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.estimateCostFromTemplate(templateId, signers)`

`POST /v1/accounts/{accountId}/templates/{templateId}/documents/estimate-cost`

Returns an unwrapped cost estimate. Signers carry `role_id`, verification/notification methods, `embedded: true` for opted-in signers and optional contiguous `step` values starting at 1, without contact data. Steps match the send payload whenever sequential signing is selected or any signer uses a digital certificate. No document is created. The app refuses a certificate signer before this call when the template has a field assigned to any signer role.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "templateId",
    "in": "path",
    "description": "The template ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "required": [
          "signers"
        ],
        "properties": {
          "require_signature_image": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "tags": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "team_id": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": [
              "string",
              "null"
            ]
          },
          "hide_signers": {
            "description": "As on creation, with its same refusals; it changes no cost.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "hide_signer_count": {
            "description": "Only with `hide_signers: true` (`400` otherwise): the signers are not told how many they are, as in **Create assignment**.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "signers": {
            "description": "At least one entry per signing role; a CopyReceiver role may be left out, and editor roles are ignored for cost calculation. An entry's `email`, `name` and `whatsapp_phone_number` are accepted as on creation; they change no cost and are not checked here.",
            "type": "array",
            "items": {
              "required": [
                "role_id"
              ],
              "properties": {
                "role_id": {
                  "description": "The template role ID associated with the signer.",
                  "type": "string",
                  "example": "fa8c14f32d732271e071998246e"
                },
                "email": {
                  "type": "string"
                },
                "name": {
                  "type": "string"
                },
                "whatsapp_phone_number": {
                  "type": "string"
                },
                "verification_method": {
                  "description": "Verification method. If provided without notification_methods, the notification method is inferred. Defaults to Email. `Email` and `Whatsapp` verification are never billed on their own — the cost comes from the notification they are paired with, so `Whatsapp` verification requires the WhatsApp notification and costs 0.45 credits per signer. `DigitalCertificate` adds the per-signer signature cost (0.45 credits) on top of the notification cost, and returns `400` when the template has placed signer fields. `IdDocumentFaceMatchBasic` verifies the signer from a photo of their government ID, a photo of them holding it and a liveness check — it requires its account feature, requires the signer to have a valid CPF in `government_id`, and is charged a per-signer fee.",
                  "type": "string",
                  "enum": [
                    "Email",
                    "Whatsapp",
                    "DigitalCertificate",
                    "IdDocumentFaceMatchBasic"
                  ],
                  "example": "Whatsapp"
                },
                "notification_methods": {
                  "description": "Notification method for this signer — exactly one, and it must be compatible with `verification_method`. If provided without verification_method, the verification method is inferred. Defaults to Email.",
                  "type": "array",
                  "items": {
                    "type": "string",
                    "enum": [
                      "Email",
                      "Whatsapp"
                    ]
                  },
                  "maxItems": 1,
                  "example": [
                    "Whatsapp"
                  ]
                },
                "sign_as": {
                  "description": "Checked as **Create document from template** checks it (`400` for anything else); `null` reads as `Sign`; it doesn't change the price.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "Sign",
                    "Approve",
                    "Acknowledge",
                    "Party",
                    "Witness",
                    "Intervening",
                    "Receipt",
                    "IssuerEndorserGuarantor",
                    "IssuerEndorserGuarantorSurety",
                    "Surety",
                    "PartySurety",
                    "JointDebtor",
                    "PartyJointDebtor",
                    "ContractingParty",
                    "ContractedParty",
                    "Landlord",
                    "Tenant",
                    "Buyer",
                    "Seller",
                    "AttorneyInFact",
                    "LegalRepresentative",
                    "Employer",
                    "Employee",
                    null
                  ]
                },
                "step": {
                  "description": "The signing order, as on creation: a `DigitalCertificate` signer must be alone in its step (`400` otherwise). It doesn't change the price.",
                  "type": "integer",
                  "minimum": 1,
                  "example": 1
                },
                "embedded": {
                  "description": "As on creation: refused without the Embed plan feature (`403 PlanRestricted`). It doesn't change the price.",
                  "type": "boolean",
                  "example": false
                }
              },
              "type": "object"
            }
          },
          "name": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": [
              "string",
              "null"
            ]
          },
          "message": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": [
              "string",
              "null"
            ]
          },
          "editor_fields": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": "array",
            "items": {
              "properties": {
                "field_id": {
                  "type": "string"
                },
                "value": {
                  "oneOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "number"
                    },
                    {
                      "type": "boolean"
                    }
                  ]
                }
              },
              "type": "object"
            }
          },
          "expires_at": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "oneOf": [
              {
                "type": "string"
              },
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "max_total_credits": {
            "description": "Accepted as on creation; it changes no cost and is not checked here.",
            "type": [
              "number",
              "null"
            ]
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "Cost estimate",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/CostEstimate"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "The roles, signers or methods sent cannot make a document (the same rules as creating it, but for the order of the steps, which only creating checks), such as a `Signer` role's `sign_as` that isn't one of the codes (`sign_as must be one of: …`); a copy receiver's `sign_as` is ignored.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 400
                },
                "message": {
                  "type": "string",
                  "example": "A signer using a digital certificate must be alone in its signing step."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "description": "The free workspace exceeds its signer limit (`FreePlanSignerLimit`), the plan lacks a verification or notification method sent, or embedded signing (`PlanRestricted`), or an OAuth app's token lacks `templates:write` (`InsufficientScope`); also a deactivated membership (`InactiveWorkspaceMember`), a workspace scheduled for deletion, or a role.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 403
                },
                "message": {
                  "type": "string",
                  "example": "WhatsApp notification is not available for your current plan."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "PlanRestricted",
                    "FreePlanSignerLimit",
                    "InsufficientScope",
                    "InactiveWorkspaceMember"
                  ],
                  "example": "PlanRestricted"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "description": "The template is not in the workspace, or is filed under a team the member does not see, or the workspace does not exist.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                },
                "message": {
                  "type": "string",
                  "example": "Template not found."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `documents.createFromTemplate(templateId, signers, options)`

`POST /v1/accounts/{accountId}/templates/{templateId}/documents`

Billable. Returns the unwrapped document. Signers already exist in the account. The app supplies each signer role exactly once, every editor field, name, optional message/expiration, and `max_total_credits`. The options carry `idempotencyKey: requestId`, serialized as the `Idempotency-Key` header, never a JSON field. A certificate signer reaches this call only for a template without signer fields. Never retried. The initial response may have no assignment yet; a subsequent document sync reads it without creating another document.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "templateId",
    "in": "path",
    "description": "The template ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  },
  {
    "name": "Idempotency-Key",
    "in": "header",
    "description": "Any text, case-sensitive and new for each document you mean to create (a UUID, say). Retrying with the same key after a lost response answers the document the first request created, as it stands now but with `assignment: null` as in the first response, and creates and charges nothing, whatever the body says. A key belongs to its template and doesn't expire, so a `failed` document keeps answering it. `404` if that document was deleted; `409` with code `IdempotencyKeyInUse` if the first request is still running: try again. A request refused before its job is queued leaves its key free.",
    "required": false,
    "schema": {
      "type": "string",
      "example": "0f8fad5b-d9cb-469f-a165-70867728950e"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "required": [
          "signers"
        ],
        "properties": {
          "signers": {
            "description": "At least one entry per `Signer` role, plus one for each `CopyReceiver` role in use.",
            "type": "array",
            "items": {
              "required": [
                "role_id"
              ],
              "properties": {
                "role_id": {
                  "description": "The template role ID associated with the signer.",
                  "type": "string",
                  "example": "fa8c14f32d732271e071998246e"
                },
                "id": {
                  "description": "An existing signer's ID. Send either `id` or `email`; `id` wins when both are sent, and an unknown `id` returns `400`. A copy recipient without an email address is accepted by ID but receives no copy by email.",
                  "type": "string",
                  "example": "fa8c140cb49b79f940aab95fddd"
                },
                "email": {
                  "description": "Used when `id` is not sent: the account's signer with this email is reused, or a new one is created with `name`. A signer whose address was recorded as typed by them while confirming their data is not reused.",
                  "type": "string",
                  "example": "signer@example.com"
                },
                "name": {
                  "description": "Full name, required when `id` is not sent. A signer created from `email` takes it; one reused keeps its own.",
                  "type": "string",
                  "example": "Maria Silva"
                },
                "whatsapp_phone_number": {
                  "description": "WhatsApp number for a signer created from `email`. Required with `email` for a signer on WhatsApp, one reused included (`400` otherwise). A signer reused from `email` keeps its own number, not this one: one without a number, on WhatsApp, answers `400` (`WhatsApp phone number is required for WhatsApp notification.`).",
                  "type": "string",
                  "example": "+5548999999999"
                },
                "verification_method": {
                  "description": "Verification method for this signer. If provided without notification_methods, the notification method is inferred. Defaults to Email. `DigitalCertificate` has the signer sign with their own ICP-Brasil certificate — it requires the Digital Certificate feature, the signer must have a CPF or CNPJ in `government_id` (a CPF requires that person's certificate; a CNPJ requires an e-CNPJ for that company), must be alone in its signing step, and is charged 0.45 credits per signer. It is refused with `400` when the template has placed signer fields, because certificate signers sign only virtual assignments. `IdDocumentFaceMatchBasic` verifies the signer from a photo of their government ID, a photo of them holding it and a liveness check — it requires the ID Document + Face Match feature, the signer must have a valid CPF in `government_id`, and is charged a per-signer fee. Only applies to signers (not copy receivers).",
                  "type": "string",
                  "enum": [
                    "Email",
                    "Whatsapp",
                    "DigitalCertificate",
                    "IdDocumentFaceMatchBasic"
                  ],
                  "example": "Email"
                },
                "notification_methods": {
                  "description": "Notification method codes for this signer. If provided without verification_method, the verification method is inferred. Defaults to Email. Only one method allowed per signer.",
                  "type": "array",
                  "items": {
                    "type": "string",
                    "enum": [
                      "Email",
                      "Whatsapp"
                    ]
                  },
                  "maxItems": 1,
                  "example": [
                    "Email"
                  ]
                },
                "embedded": {
                  "description": "Mark this signer as embedded: they sign inside an iframe in your application through a short-lived embed session, and your backend gets no signing link for them (`signing_urls` returns `url: null, embedded: true`). They still receive the normal invitation with their code, and can also sign from it. Requires the Embed plan feature (`403 PlanRestricted` otherwise) and works with Email or Whatsapp verification. Defaults to `false`.",
                  "type": "boolean",
                  "example": false
                },
                "step": {
                  "description": "Positive integer that controls signing order. Signers sharing the same step sign in parallel; a step activates only after every signer in the previous step has signed. If supplied for any role it must be supplied for all, forming a contiguous sequence starting at 1. Copy receivers ignore this field.",
                  "type": "integer",
                  "minimum": 1,
                  "example": 1
                },
                "sign_as": {
                  "description": "The capacity this role's signer signs in, as **Create assignment** takes it: `Sign`, plain signing, when left out or `null`; any other value prints on the signer's row of the certificate page as the sender's statement, and is read back with **Get signer capacities** once the assignment is created. Matched exactly; anything else answers `400` before any document is made, and so does an `id` sent with it that is empty or neither text nor a number. Copy receivers ignore this field.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "Sign",
                    "Approve",
                    "Acknowledge",
                    "Party",
                    "Witness",
                    "Intervening",
                    "Receipt",
                    "IssuerEndorserGuarantor",
                    "IssuerEndorserGuarantorSurety",
                    "Surety",
                    "PartySurety",
                    "JointDebtor",
                    "PartyJointDebtor",
                    "ContractingParty",
                    "ContractedParty",
                    "Landlord",
                    "Tenant",
                    "Buyer",
                    "Seller",
                    "AttorneyInFact",
                    "LegalRepresentative",
                    "Employer",
                    "Employee",
                    null
                  ],
                  "example": "Witness"
                }
              },
              "type": "object"
            }
          },
          "editor_fields": {
            "description": "Values for the fields placed on the template's `Editor` role, baked into the generated document. The `Editor` role takes no `signers` entry: it is filled only through this list. Every field placed on it needs an entry with a non-empty `value` (`400` otherwise); when it has no fields, send nothing. A CPF field's value written in digits must be a valid CPF (`400` naming the field); other text is stamped as given. So is a date field's, unless it names a day that doesn't exist, such as 31 February (`400` naming the field). A date field's `2027-02-28` is printed as `28/02/2027`. In `signers`, every `Signer` role needs an entry (`400` otherwise), and a `CopyReceiver` role takes an entry only for someone who should receive the certified document; a copy receiver's `verification_method`, `notification_methods`, `step` and `sign_as` are ignored.",
            "type": "array",
            "items": {
              "required": [
                "field_id",
                "value"
              ],
              "properties": {
                "field_id": {
                  "description": "The field identifier, matching the field_id in the template data.",
                  "type": "string",
                  "example": "fa8c14f3af99d2846d1789de4ba"
                },
                "value": {
                  "description": "The value to assign to the field: text, a number or `true`. A list or an object answers `400`.",
                  "example": "Field value",
                  "oneOf": [
                    {
                      "type": "string",
                      "minLength": 1
                    },
                    {
                      "type": "number"
                    },
                    {
                      "type": "boolean",
                      "enum": [
                        true
                      ]
                    }
                  ]
                }
              },
              "type": "object"
            }
          },
          "name": {
            "description": "Title for the document. Defaults to the template name.",
            "type": [
              "string",
              "null"
            ],
            "maxLength": 255,
            "example": "sample-contract-one-page.pdf"
          },
          "message": {
            "description": "Optional message sent to signers.",
            "type": [
              "string",
              "null"
            ],
            "example": "Message to the signers"
          },
          "expires_at": {
            "description": "The assignment's expiration: an ISO 8601 date-time or date, or a Unix time; `null`, the number `0`, an empty string or left out, no expiration. Must be at least one hour in the future and no later than 2106-02-07T06:28:15Z. A UTC offset in the value is honored (`2026-12-31T23:59:59-03:00` is `2027-01-01T02:59:59Z`); a value without one is read as UTC, and a date alone (`2026-12-31`) means 23:59 UTC that day. A number, or text that is one, is Unix time in seconds; a value that can't be read as a date, an impossible one such as `2030-02-30` included, answers `400`.",
            "example": "2099-12-31T23:59:59Z",
            "oneOf": [
              {
                "type": "string"
              },
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "tags": {
            "description": "Tag names to attach to the new document. Names that don't exist are auto-created; one a new tag can't take (over 64 characters once trimmed, each run of whitespace counted as one space) answers `400` with `errors`, before any document is made; the entry names the field `name`. The template's default-document-tags are always applied; values here are merged on top (duplicates removed).",
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "team_id": {
            "description": "Files the document under a team you belong to (owners: any team of the workspace); its members see it, as the team is set up. Left out, `null` or an empty string, no team: everyone in the workspace sees it, as before. A template filed under a team files every document sent from it under that team instead, one the sender must belong to (owners: any): leave `team_id` out or name that team; another team answers `400`.",
            "type": [
              "string",
              "null"
            ]
          },
          "require_signature_image": {
            "description": "`true`: a signer signs only once they have a signature image, as in **Create assignment**; the assignment is made with it. `false`, `null` or left out, signing as before; anything else answers `400`, before any document is made. A `DigitalCertificate` signer needs none.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "hide_signers": {
            "description": "Paid plans only (`403`, `PlanRestricted`). `true`: the signers are hidden from each other, as in **Create assignment**; the assignment is made with it. Not with a `DigitalCertificate` signer (`400`). `false`, `null` or left out, as before; anything else answers `400`.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "hide_signer_count": {
            "description": "Only with `hide_signers: true` (`400` otherwise): the signers are not told how many they are, as in **Create assignment**.",
            "type": [
              "boolean",
              "null"
            ],
            "example": false
          },
          "max_total_credits": {
            "description": "Optional ceiling on what this request may spend (`null` or left out, none): refused with `409` and code `CreditCeilingExceeded`, nothing charged, when its `total_credits` is above this. Send the `total_credits` of the last estimate. A value that is not a number of credits, zero or more, answers `400`; numeric text counts, as a form-encoded body sends it. If the cost rises after the request is accepted, as when the plan's documents run out, nothing is charged, the document ends `failed` and `document_processing_failed` carries the reason in `error_message`.",
            "type": [
              "number",
              "null"
            ],
            "minimum": 0,
            "example": 1.5
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created document",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/Document"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/BadRequest",
    "description": "The roles, signers, steps, methods or editor fields sent cannot make a document, `require_signature_image` is not `true`, `false` or `null`, `team_id` names no team of the workspace, one the member does not belong to, or another team than the template's (`A document from a template filed under a team goes under that team.`), the template's team is not one the member belongs to, or the workspace lacks the documents (`InsufficientDocuments`) or credits (`InsufficientCredits`) it needs (e.g. `Signer id or email is required.`). A `Failed` template whose PDF can't be opened answers `The file could not be processed.`. A value JSON can't hold, such as broken characters from a form, answers `Invalid input.`. A field refused by name, such as an attribute it doesn't take, a `name` or `message` that is not text, a `message` over 65,535 bytes as stored (an emoji takes about 13), a signer's `name` or `whatsapp_phone_number` sent with an `email` that is not text (a list or an object), `tags` or `team_id`, comes with `errors`; a refused signer, role or editor field (`Invalid email.`, `Name is required.`) carries `message` only, and a refused CPF is named in `message`. A `Signer` role's `sign_as` that isn't one of the codes answers `sign_as must be one of: …`, and an `id` sent with it that is empty or neither text nor a number `Signer ID must be a string.`, as any `id` that is a list or an object; a copy receiver's `sign_as` is ignored. One signer on two roles answers `The same signer cannot be assigned to more than one role.`, named by `id` or by an `email` a signer holds; an `email` no signer holds yet answers it after every other check when sent (letter case aside) on two `CopyReceiver` roles, or on two `Signer` roles unless they are its two capacities: two different `sign_as`. The one exception: a signer may also be the copy receiver. On a template with placed signer fields, whose fields carry no `sign_as`, that `email` is refused on two `Signer` roles whatever their `sign_as`."
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The template or another resource the request names does not exist, or the template's file is not in storage."
  },
  "409": {
    "description": "The request costs more than `max_total_credits` (`CreditCeilingExceeded`), or another request with this `Idempotency-Key` is still running (`IdempotencyKeyInUse`). With no `code`: the `Idempotency-Key` already made a document the member does not see (`This Idempotency-Key was already used for another request.`), or the template moved to another team while the document was being made (`The template moved to another team meanwhile: try again.`), and nothing is sent.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "$ref": "#/components/schemas/SendConflict"
            }
          ]
        }
      }
    }
  },
  "429": {
    "description": "On the free plan, the invitations don't fit the daily signer email limit now (`FreePlanEmailLimit`, with `Retry-After` giving the seconds until they do), or they are more than the whole daily limit (`FreePlanEmailLimitExceeded`): send to fewer signers at a time, or offer the upgrade. Nothing is made or charged. Requests sent close together can each find room and still not all fit: the document that doesn't ends `failed`, with the reason in `error_message` of `document_processing_failed`.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                },
                "message": {
                  "type": "string",
                  "example": "The free plan has reached its daily signer email limit. Try again in 3 hours."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "FreePlanEmailLimit",
                    "FreePlanEmailLimitExceeded"
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 429,
          "data": null,
          "message": "The free plan has reached its daily signer email limit. Try again in 3 hours.",
          "code": "FreePlanEmailLimit"
        }
      }
    }
  },
  "503": {
    "description": "On the free plan, the daily signer email limit could not be checked just now. Nothing is made or charged; try again in a moment.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 503
                },
                "message": {
                  "type": "string",
                  "example": "Could not reserve email sending capacity. Try again in a moment."
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 503,
          "data": null,
          "message": "Could not reserve email sending capacity. Try again in a moment."
        }
      }
    }
  },
  "403": {
    "description": "The free workspace exceeds its signer limit (`FreePlanSignerLimit`), the plan lacks a verification or notification method sent, embedded signing, or Teams for a `team_id` sent (`PlanRestricted`), as for any document sent from a template filed under a team, or an OAuth app's token lacks `templates:write` (`InsufficientScope`); also a deactivated membership (`InactiveWorkspaceMember`), a workspace scheduled for deletion, or a role.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 403
                },
                "message": {
                  "type": "string",
                  "example": "WhatsApp notification is not available for your current plan."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "PlanRestricted",
                    "FreePlanSignerLimit",
                    "InsufficientScope",
                    "InactiveWorkspaceMember"
                  ],
                  "example": "PlanRestricted"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `assignments.estimateResendCost(documentId, assignmentId, signerId)`

`POST /v1/documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/estimate-resend-cost`

No body. Returns the current compact resend cost estimate shown above. The app checks the quote before confirmation and again before the resend.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "assignmentId",
    "in": "path",
    "description": "The assignment ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  },
  {
    "name": "signerId",
    "in": "path",
    "description": "The signer ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "Cost estimate",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/ResendCostEstimate"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The document is not found (not in the workspace, or of a team the member does not see), or the assignment or signer is not on it."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `assignments.resendNotification(documentId, assignmentId, signerId)`

`PUT /v1/documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/resend`

No body. Billable. Returns `{ is_sent, document_id, signer_id }`. Only a boolean true confirms the resend. Delivery and opening come from notification history. Never retried.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "assignmentId",
    "in": "path",
    "description": "The assignment ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  },
  {
    "name": "signerId",
    "in": "path",
    "description": "The signer ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "Resend result",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "properties": {
                    "is_sent": {
                      "type": "boolean"
                    },
                    "document_id": {
                      "type": "string"
                    },
                    "signer_id": {
                      "type": "string"
                    }
                  },
                  "type": "object"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "The assignment no longer waits for signatures, the document is closed (certificated, declined, cancelled, expired or failed) or its deadline (`expires_at`) has passed, the signer is not part of the assignment, has already signed, or waits for an earlier signing step; the signer was reminded less than 2 minutes ago, or is being reminded now, or the workspace already reminded them 10 times in the 24 hours since the first of those reminders (one that may have gone out counts; the signer asking for their link again doesn't; for a document of an envelope, a reminder through the envelope or any of its documents counts); or the account lacks credits for the reminder.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 400
                },
                "message": {
                  "type": "string",
                  "example": "This signer has already signed."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "404": {
    "description": "The assignment is not on this document, or the signer is not a contact of the workspace.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                },
                "message": {
                  "type": "string",
                  "example": "Assignment not found."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "With a user's token or key, a deactivated membership, a role or an OAuth scope refuses it."
  },
  "429": {
    "description": "On the free plan, the daily signer email limit has no room for the e-mail now (`FreePlanEmailLimit`, with `Retry-After` giving the seconds until it has). The e-mail does not go out.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                },
                "message": {
                  "type": "string",
                  "example": "The free plan has reached its daily signer email limit. Try again in 3 hours."
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "FreePlanEmailLimit"
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "503": {
    "description": "On the free plan, the daily signer email limit could not be checked just now. The e-mail does not go out, but the attempt counts as a reminder, toward both limits under `400`. The next one must meet both: 2 minutes after this one and, if this was the tenth, the end of the 24 hours; it can go at whichever comes later.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 503
                },
                "message": {
                  "type": "string",
                  "example": "Could not reserve email sending capacity. Try again in a moment."
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `webhooks.listEndpoints()`

`GET /v1/accounts/{accountId}/webhooks/endpoints`

Returns the unwrapped list of endpoints, oldest first. The cron reads it once per Assinafy workspace while webhooks are on, to find the endpoint it stored and any endpoint at its own route it no longer knows. OAuth tokens need `account:read`.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "url",
    "in": "query",
    "description": "Only the endpoint registered with exactly this URL.",
    "required": false,
    "schema": {
      "type": "string",
      "format": "uri"
    },
    "example": "https://example.com/webhooks/assinafy"
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The endpoints",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/WebhookEndpoint"
                  }
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "$ref": "#/components/responses/WorkspaceNotFound"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `webhooks.createEndpoint(payload)`

`POST /v1/accounts/{accountId}/webhooks/endpoints`

Returns the created endpoint. The app sends `name: "Twenty"`, the route URL with its `token` query parameter, the contact email from `ASSINAFY_WEBHOOK_EMAIL`, the events in `WEBHOOK_EVENTS` and `signing_enabled: true` with both API keys and OAuth connections. The creation response includes `secret` once; the app stores it with the endpoint and verifies every delivery. A missing secret fails registration; the next reconciliation replaces the orphan. Legacy unsigned OAuth endpoints and endpoints with signatures disabled are replaced with signed endpoints. Accounts allow one endpoint on free plans and up to three on paid plans; the app uses one slot and leaves other URLs alone. A 403 (no free endpoint slot, or a connection without `webhooks:write`) is logged and the workspace keeps polling. OAuth tokens need `webhooks:write`.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "required": [
          "url",
          "email",
          "events"
        ],
        "properties": {
          "url": {
            "description": "URL that receives the events: `https` for a new or changed URL (a URL stored before keeps working). Its host must resolve to a public address: one that resolves to a private, loopback, link-local or other reserved address is refused with `400`, and one that does not resolve gets no deliveries. Deliveries don't follow redirects: a `3xx` answer counts as a failed delivery.",
            "type": "string",
            "format": "uri",
            "maxLength": 255,
            "example": "https://example.com/webhooks/assinafy"
          },
          "email": {
            "description": "Contact email for delivery-failure notices.",
            "type": "string",
            "format": "email",
            "example": "ops@example.com"
          },
          "events": {
            "description": "Event types to deliver (see `GET /v1/webhooks/event-types`).",
            "type": "array",
            "items": {
              "type": "string"
            },
            "example": [
              "document_ready",
              "signer_signed_document"
            ]
          },
          "name": {
            "description": "Label to tell endpoints apart.",
            "type": "string",
            "maxLength": 255,
            "example": "ERP"
          },
          "is_active": {
            "description": "Whether events are delivered. Defaults to `true`.",
            "type": "boolean",
            "example": true
          },
          "signing_enabled": {
            "description": "Sign deliveries with a Standard Webhooks signature. Defaults to `false`.",
            "type": "boolean",
            "example": true
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created endpoint",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "object",
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/WebhookEndpoint"
                    },
                    {
                      "properties": {
                        "secret": {
                          "description": "Standard Webhooks signing secret: `whsec_` followed by the base64-encoded key. Present only when `signing_enabled` is `true`.",
                          "type": "string",
                          "example": "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
                        }
                      },
                      "type": "object"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ValidationError"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "Not an owner, or the account already has as many endpoints as its plan allows (`PlanRestricted`)."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "404": {
    "$ref": "#/components/responses/WorkspaceNotFound"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `webhooks.updateEndpoint(endpointId, patch)`

`PUT /v1/accounts/{accountId}/webhooks/endpoints/{endpointId}`

Returns the updated endpoint. Sent only when the stored endpoint drifted: another route URL, another contact email, other events or deactivated; the app sends `url`, `email`, `events` and `is_active: true`. OAuth tokens need `webhooks:write`.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "endpointId",
    "in": "path",
    "description": "The webhook endpoint ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "properties": {
          "url": {
            "description": "`https` for a changed URL.",
            "type": "string",
            "format": "uri",
            "maxLength": 255,
            "example": "https://example.com/webhooks/assinafy"
          },
          "email": {
            "type": "string",
            "format": "email",
            "example": "ops@example.com"
          },
          "events": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "example": [
              "document_ready"
            ]
          },
          "name": {
            "type": "string",
            "maxLength": 255,
            "example": "ERP"
          },
          "is_active": {
            "type": "boolean",
            "example": false
          },
          "signing_enabled": {
            "type": "boolean",
            "example": true
          }
        },
        "type": "object"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The updated endpoint",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "object",
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/WebhookEndpoint"
                    },
                    {
                      "properties": {
                        "secret": {
                          "description": "Standard Webhooks signing secret: `whsec_` followed by the base64-encoded key. Present only when this request turned signing on.",
                          "type": "string",
                          "example": "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
                        }
                      },
                      "type": "object"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ValidationError"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "Not an owner, or an OAuth application's token without the scope."
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `webhooks.deleteEndpoint(endpointId)`

`DELETE /v1/accounts/{accountId}/webhooks/endpoints/{endpointId}`

No body. Frees the slot. Used when webhooks are turned off, on uninstall, and for endpoints at the app's route that are not the stored one. Endpoints at other URLs are never deleted. OAuth tokens need `webhooks:write`.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "endpointId",
    "in": "path",
    "description": "The webhook endpoint ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "Endpoint deleted",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {},
                  "example": [],
                  "maxItems": 0
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden",
    "description": "Not an owner, or an OAuth application's token without the scope."
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `oauth.revokeToken({ token, tokenTypeHint, clientId, clientSecret })`

`POST /v1/oauth/revoke`

Form-encoded; tokenTypeHint maps to token_type_hint and clientId/clientSecret to client_id/client_secret. Returns void. Requires both client credentials in the lifecycle hook. Uses the current access token because Twenty does not expose refresh tokens to the app. Access-token revocation blocks the supplied access token but leaves its refresh token usable. Revoke the authorization in Assinafy Connected apps to end the connection completely. No retries; failures are logged by error name only.

Request body:

```json
{
  "required": true,
  "content": {
    "application/x-www-form-urlencoded": {
      "schema": {
        "$ref": "#/components/schemas/OAuthRevokeRequest"
      }
    },
    "application/json": {
      "schema": {
        "$ref": "#/components/schemas/OAuthRevokeRequest"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "Revoked",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "description": "Always empty.",
                  "type": "array",
                  "items": {},
                  "maxItems": 0
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "`invalid_request` — the body is plain text, a number or a boolean.",
    "content": {
      "application/json": {
        "schema": {
          "properties": {
            "error": {
              "type": "string",
              "example": "invalid_request"
            },
            "error_description": {
              "type": "string",
              "example": "Invalid input."
            }
          },
          "type": "object"
        }
      }
    }
  },
  "401": {
    "description": "`invalid_client`. Every token outcome (revoked, already revoked, unknown, malformed) always returns 200; only failed client authentication returns 401.",
    "content": {
      "application/json": {
        "schema": {
          "properties": {
            "error": {
              "type": "string",
              "example": "invalid_client"
            },
            "error_description": {
              "type": "string",
              "example": "Client authentication failed."
            }
          },
          "type": "object"
        }
      }
    }
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `OAuth token exchange and refresh (managed by Twenty)`

`POST /v1/oauth/token`

Twenty sends form-encoded authorization_code or refresh_token requests, validates its state, stores tokens, and rotates the refresh token. The app does not implement another callback or token store.

Request body:

```json
{
  "required": true,
  "content": {
    "application/x-www-form-urlencoded": {
      "schema": {
        "$ref": "#/components/schemas/OAuthTokenRequest"
      }
    },
    "application/json": {
      "schema": {
        "$ref": "#/components/schemas/OAuthTokenRequest"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The token response",
    "content": {
      "application/json": {
        "schema": {
          "properties": {
            "access_token": {
              "type": "string"
            },
            "issued_token_type": {
              "description": "Present only for the token-exchange grant, per RFC 8693 §2.2.1.",
              "type": "string",
              "example": "urn:ietf:params:oauth:token-type:access_token"
            },
            "token_type": {
              "type": "string",
              "example": "Bearer"
            },
            "expires_in": {
              "description": "For the token-exchange grant, clamped to the subject token's own remaining lifetime as well as the exchanged-token TTL — never longer than either.",
              "type": "integer",
              "example": 3600
            },
            "refresh_token": {
              "description": "Present only when the `offline_access` scope was requested AND consented on the authorization_code/refresh_token grants. Never present for the token-exchange grant. Without it a client must send the user through the authorization flow again once the access token expires.",
              "type": [
                "string",
                "null"
              ]
            },
            "scope": {
              "description": "The scope of the ACCESS token. `offline_access` is a request-time signal rather than a permission, so it never appears here even when it was requested.",
              "type": "string",
              "example": "documents:read"
            },
            "id_token": {
              "description": "A signed OIDC id_token (RS256). Present only on the `authorization_code` grant, when the openid scope was granted.",
              "type": [
                "string",
                "null"
              ]
            }
          },
          "type": "object"
        }
      }
    }
  },
  "400": {
    "description": "`invalid_grant` (bad, expired, replayed, or wrong-client authorization code; a `code_verifier` outside the RFC 7636 grammar of 43-128 unreserved characters; redirect_uri mismatch; a refresh token whose authorization no longer includes `offline_access`; for token-exchange, a `subject_token` that is unusable, itself an exchanged token, not visible to service clients, or expired), `invalid_target` (a `resource` this server does not issue tokens for, one disagreeing with the authorized value, or — for token-exchange — one other than this API's own resource identifier), `invalid_scope` (token-exchange only: the requested `scope` is not a subset of the subject token's own scopes), `invalid_request` (token-exchange only: an unsupported `subject_token_type`/`requested_token_type`), or `unsupported_grant_type`",
    "content": {
      "application/json": {
        "schema": {
          "properties": {
            "error": {
              "type": "string",
              "enum": [
                "invalid_grant",
                "invalid_target",
                "invalid_scope",
                "invalid_request",
                "unsupported_grant_type"
              ]
            },
            "error_description": {
              "type": "string"
            }
          },
          "type": "object"
        }
      }
    }
  },
  "401": {
    "description": "`invalid_client` — unknown/disabled client or failed client authentication. The description never reveals whether client_id exists.",
    "content": {
      "application/json": {
        "schema": {
          "properties": {
            "error": {
              "type": "string",
              "example": "invalid_client"
            },
            "error_description": {
              "type": "string",
              "example": "Client authentication failed."
            }
          },
          "type": "object"
        }
      }
    }
  },
  "429": {
    "description": "Rate limit exceeded; wait the `Retry-After` seconds. Limited per caller IP.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                }
              }
            }
          ]
        }
      }
    }
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```


### `contracts.get(documentId)`

`GET /v1/accounts/{accountId}/documents/{documentId}/contract`

No body. Returns `IDocumentContract | IDocumentContractAmendment` unwrapped. A root contract includes its related instruments in `amendments`; an instrument returns its link and proposed or applied changes. The read remains available after the workspace loses its contract-tracking plan. OAuth requires `documents:read`. The Twenty panel edits root contracts only; an instrument is shown as a read-only summary. The app never persists contract taxpayer IDs, metadata or raw provider payloads in Twenty.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The contract terms, or the amendment",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "required": [
                    "resource"
                  ],
                  "oneOf": [
                    {
                      "$ref": "#/components/schemas/DocumentContract"
                    },
                    {
                      "$ref": "#/components/schemas/DocumentContractAmendment"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "examples": {
          "contract": {
            "$ref": "#/components/examples/ContractWithAmendments"
          },
          "amendment": {
            "$ref": "#/components/examples/ContractAmendmentPending"
          }
        }
      }
    }
  },
  "404": {
    "$ref": "#/components/responses/NoContractTerms"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```


### `contracts.set(documentId, payload)`

`PUT /v1/accounts/{accountId}/documents/{documentId}/contract`

Creates root terms or changes only supplied attributes. Returns the saved root contract or amendment link unwrapped. OAuth requires `documents:write`, and a contract-tracking plan is required. The app manages root terms; the complete upstream schema below also describes instrument links, which are managed in Assinafy. Omitted fields are preserved; `external_references`, when sent, replaces the whole list.

When updating existing terms, send their `updated_at` exactly as read; a concurrent change returns HTTP 409 with `code: ContractChanged` and writes nothing. New terms have no previous timestamp, so omit it. The API compares timestamps to the second. A changed `end_date` starts a new `term`. Existing active contracts cannot go back to draft; lifecycle expiration and the dedicated termination endpoint close them, and renewal reopens an expired contract.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "$ref": "#/components/schemas/DocumentContractInput"
      },
      "examples": {
        "full": {
          "$ref": "#/components/examples/ContractUpdateFull"
        },
        "partial": {
          "$ref": "#/components/examples/ContractUpdatePartial"
        },
        "references": {
          "$ref": "#/components/examples/ContractUpdateReferences"
        },
        "link": {
          "$ref": "#/components/examples/ContractAmendmentLink"
        }
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The contract terms as saved, or the amendment as linked",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "required": [
                    "resource"
                  ],
                  "oneOf": [
                    {
                      "$ref": "#/components/schemas/DocumentContract"
                    },
                    {
                      "$ref": "#/components/schemas/DocumentContractAmendment"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "examples": {
          "contract": {
            "$ref": "#/components/examples/Contract"
          },
          "amendmentPending": {
            "$ref": "#/components/examples/ContractAmendmentPending"
          },
          "amendmentApplied": {
            "$ref": "#/components/examples/ContractAmendmentApplied"
          }
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ContractInputError"
  },
  "403": {
    "$ref": "#/components/responses/ContractPlanRestricted"
  },
  "409": {
    "$ref": "#/components/responses/ContractChanged"
  },
  "404": {
    "description": "The document is not in the workspace, the `parent_document_id` names a document outside it or of a team the member does not see, or `parent_document_id: null` is sent for a document that is not an amendment.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                },
                "message": {
                  "type": "string",
                  "example": "Document not found."
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 404,
          "message": "Document not found."
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```


### `contracts.renew(documentId, payload)`

`POST /v1/accounts/{accountId}/documents/{documentId}/contract/renew`

Starts the next term and returns `IDocumentContract` unwrapped. OAuth requires `documents:write` and a contract-tracking plan. The app sends the current `term` and `updated_at`. Without a new `end_date`, renewal advances the current date by `renewal_term_months` (12 when unset). An explicit date must be later than the current end date; an optional `value` changes the amount. Renewal increments `term`, reopens an expired contract and starts its lifecycle alerts again; a terminated contract cannot be renewed.

The original term/date and concurrency timestamp must be kept after an uncertain response. Repeating those values cannot advance another term: the API refuses the stale term/date with HTTP 400 or the stale timestamp with HTTP 409. Read the terms again to establish the result before proposing another renewal.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Request body:

```json
{
  "required": false,
  "content": {
    "application/json": {
      "schema": {
        "properties": {
          "end_date": {
            "description": "The new end date, after the current one. Absent, empty or `null`: the current end date plus the renewal term, stepped until it is today or later; `term` is then required.",
            "type": [
              "string",
              "null"
            ],
            "format": "date"
          },
          "value": {
            "description": "The new value, two decimal places at most; unchanged when not sent, cleared by `null`.",
            "type": [
              "number",
              "null"
            ],
            "maximum": 9999999999999.99,
            "minimum": 0
          },
          "term": {
            "description": "The term this renewal starts from, the contract's current `term`. Required unless `end_date` is sent; for a contract in another term the renewal is refused, so a repeated request never renews twice.",
            "type": "integer",
            "minimum": 1,
            "example": 1
          },
          "updated_at": {
            "description": "Optional precondition: the contract's `updated_at` as read. Changed since: `409`, nothing renewed.",
            "type": [
              "string",
              "null"
            ],
            "format": "date-time",
            "example": "2026-10-23T12:00:00Z"
          }
        },
        "type": "object"
      },
      "examples": {
        "by_term": {
          "$ref": "#/components/examples/ContractRenewByTerm"
        },
        "explicit": {
          "$ref": "#/components/examples/ContractRenewExplicit"
        }
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The renewed contract",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "required": [
                    "resource"
                  ],
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/DocumentContract"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "examples": {
          "renewed": {
            "$ref": "#/components/examples/ContractRenewed"
          }
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ContractInputError"
  },
  "403": {
    "$ref": "#/components/responses/ContractPlanRestricted"
  },
  "409": {
    "$ref": "#/components/responses/ContractChanged"
  },
  "404": {
    "$ref": "#/components/responses/NoContractTerms"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```


### `contracts.terminate(documentId, payload)`

`POST /v1/accounts/{accountId}/documents/{documentId}/contract/terminate`

Closes the contract and returns `IDocumentContract` unwrapped. OAuth requires `documents:write` and a contract-tracking plan. The optional `reason` is recorded in Assinafy’s document activity. Send the last-read `updated_at` to reject a concurrent change with HTTP 409. Termination stops contract lifecycle alerts; it does not delete the document or cancel a signature assignment.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "$ref": "#/components/parameters/DocumentId"
  }
]
```

Request body:

```json
{
  "required": false,
  "content": {
    "application/json": {
      "schema": {
        "properties": {
          "reason": {
            "description": "Kept in the `document_contract_terminated` event; HTML is stripped.",
            "type": [
              "string",
              "null"
            ],
            "maxLength": 500
          },
          "updated_at": {
            "description": "Optional precondition: the contract's `updated_at` as read. Changed since: `409`, nothing terminated.",
            "type": [
              "string",
              "null"
            ],
            "format": "date-time",
            "example": "2026-10-23T12:00:00Z"
          }
        },
        "type": "object"
      },
      "examples": {
        "with_reason": {
          "$ref": "#/components/examples/ContractTerminate"
        }
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The terminated contract",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "required": [
                    "resource"
                  ],
                  "allOf": [
                    {
                      "$ref": "#/components/schemas/DocumentContract"
                    }
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "examples": {
          "terminated": {
            "$ref": "#/components/examples/ContractTerminated"
          }
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/ContractInputError"
  },
  "403": {
    "$ref": "#/components/responses/ContractPlanRestricted"
  },
  "409": {
    "$ref": "#/components/responses/ContractChanged"
  },
  "404": {
    "$ref": "#/components/responses/NoContractTerms"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `envelopes.estimateCost(payload)`

`POST /v1/accounts/{accountId}/envelopes/estimate-cost`

Quote the same documents, virtual method, signer IDs, channels and dates as creation. No credit ceiling is sent for a quote.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "$ref": "#/components/schemas/EnvelopeCreateRequest"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "Cost estimate and balances",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/CostEstimate"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "Refused on the same fields as creation, in `errors`, and with `message` alone for a method the platform does not know or a pairing it refuses. What creation checks while it creates each document (a signer's missing contact, a page or field not found, a deadline or copy receiver it refuses, the balance) is not checked here: `has_sufficient_resources` says what the balance allows.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            }
          ]
        },
        "example": {
          "status": 400,
          "message": "Add at least one item to documents.",
          "errors": [
            {
              "field": "documents",
              "code": "Required",
              "message": "Add at least one item to documents."
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/EnvelopesFeatureForbidden"
  },
  "404": {
    "$ref": "#/components/responses/NotFound",
    "description": "The workspace does not exist."
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `envelopes.create(payload, { idempotencyKey })`

`POST /v1/accounts/{accountId}/envelopes`

One confirmed send with max_total_credits and the primary requestId as Idempotency-Key. The member gets the first record summary. Delivery and signing are tracked per PDF.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  },
  {
    "name": "Idempotency-Key",
    "in": "header",
    "description": "Any text, case-sensitive and new for each envelope you mean to create (a UUID, say). Retrying with the same key after a lost response answers the envelope the first request created, and creates and charges nothing, whatever the body says. A key belongs to its workspace and doesn't expire; one used for another member's envelope you don't see answers `409` without a code. `409` with code `IdempotencyKeyInUse` if the first request is still running: try again. An empty value counts as no key, as on template documents.",
    "required": false,
    "schema": {
      "type": "string",
      "example": "0f8fad5b-d9cb-469f-a165-70867728950e"
    }
  }
]
```

Request body:

```json
{
  "required": true,
  "content": {
    "application/json": {
      "schema": {
        "$ref": "#/components/schemas/EnvelopeCreateRequest"
      }
    }
  }
}
```

Responses:

```json
{
  "200": {
    "description": "The created envelope",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/DocumentEnvelope"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "description": "Refused as sent; nothing was created or charged. Each field at fault is an entry of `errors` (a list refused as a whole is not read item by item), an item of a list named by its index (`documents[1].signer_ids`): `name`; `message` (not text) or a `message` over 65,535 bytes as stored; `reminder` (other than `daily`, `weekly` or `null`); `require_signature_image` (other than `true`, `false` or `null`); `hide_signers` (the same, or with a digital-certificate signer); `hide_signer_count` (the same, or without `hide_signers`); `signers` and `documents` (missing, empty, not a list, or more than 20 signers or 20 documents; `documents` also when its documents hold more than 2,000 fields between them, a virtual document's being one per signer, or more than 100 copy receivers); `signers[i].id` (missing, listed twice, not a signer of the workspace, or on no document); `signers[i].verification_method` (not a code); `signers[i].notification_methods` (not a list of codes); `signers[i].step` (sent at all); `signers[i].sign_as` (not one of the codes, matched exactly as on an assignment); `documents[i].id` (missing, listed twice, or a document that can't take the assignment: not found, not `metadata_ready`, or already assigned); `documents[i].method` (other than `virtual` or `collect`); `documents[i].entries` (missing for `collect`, or not a list of pages with fields naming their `signer_id`); `documents[i].entries[j].fields[k].display_settings` (text that holds no JSON object), or its box or font size (neither a number nor text starting with one); `documents[i].entries[j].fields[k]` (a `field_name` or `field_required` it can't keep, named in the `message`); `documents[i].expires_at` (not text, a number or null); `documents[i].signer_ids` (missing, not a list of ids, a signer not listed once in `signers`, for `collect` not exactly the signers on its fields, or a digital-certificate signer on a `collect` document or with another signer). A page or field the assignment doesn't find on a `collect` document (or a `page_id` or `field_id` that is a list or an object), a method code the platform doesn't know, a verification and notification that don't pair, a signer without the e-mail or WhatsApp number their method needs, an `embedded` other than `true`, `false`, `1` or `0` (`null` reads as left out, as on an assignment) or set for a signer verified other than by Email or WhatsApp, an `expires_at` or `copy_receiver_ids` the assignment refuses, and a document another request assigned or put back into processing meanwhile answer `400` with `message` only, as on an assignment; a balance too low for the envelope also with its `code`, `InsufficientDocuments` or `InsufficientCredits`.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            }
          ]
        },
        "example": {
          "status": 400,
          "message": "This signer is on no document.",
          "errors": [
            {
              "field": "signers[1].id",
              "code": "Invalid",
              "message": "This signer is on no document."
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/EnvelopesFeatureForbidden"
  },
  "404": {
    "$ref": "#/components/responses/NotFound"
  },
  "409": {
    "description": "The envelope costs more than `max_total_credits` (`CreditCeilingExceeded`), or another request with this `Idempotency-Key` is still running (`IdempotencyKeyInUse`); or the key was used for another member's envelope the caller doesn't see (no `code`).",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "$ref": "#/components/schemas/SendConflict"
            }
          ]
        }
      }
    }
  },
  "429": {
    "description": "On the free plan, the invitations don't fit the daily signer email limit now (`FreePlanEmailLimit`, with `Retry-After` giving the seconds until they do), or they are more than the whole daily limit (`FreePlanEmailLimitExceeded`): send to fewer signers at a time, or offer the upgrade. Nothing is created or charged.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                },
                "code": {
                  "type": "string",
                  "enum": [
                    "FreePlanEmailLimit",
                    "FreePlanEmailLimitExceeded"
                  ]
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 429,
          "data": null,
          "message": "The free plan has reached its daily signer email limit. Try again in 3 hours.",
          "code": "FreePlanEmailLimit"
        }
      }
    }
  },
  "503": {
    "description": "On the free plan, the daily signer email limit could not be checked just now. Nothing is created or charged; try again in a moment.",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 503
                },
                "message": {
                  "type": "string",
                  "example": "Could not reserve email sending capacity. Try again in a moment."
                }
              },
              "type": "object"
            }
          ]
        },
        "example": {
          "status": 503,
          "data": null,
          "message": "Could not reserve email sending capacity. Try again in a moment."
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `embed.listOrigins()`

`GET /v1/accounts/{accountId}/embed-origins`

Read the workspace allowlist using its API key. A member cannot change the registered origins through this app.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/AccountId"
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The allowed origins",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/EmbedOrigin"
                  }
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "404": {
    "$ref": "#/components/responses/WorkspaceNotFound"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

### `embed.createSession(documentId, assignmentId, signerId)`

`POST /v1/documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/embed-sessions`

No body. Open the returned single-use URL in the signer’s iframe before expiry. The signing page exchanges its token directly with Assinafy.

Parameters:

```json
[
  {
    "$ref": "#/components/parameters/DocumentId"
  },
  {
    "name": "assignmentId",
    "in": "path",
    "description": "The assignment ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  },
  {
    "name": "signerId",
    "in": "path",
    "description": "The signer ID.",
    "required": true,
    "schema": {
      "type": "string"
    }
  }
]
```

Responses:

```json
{
  "200": {
    "description": "The embed session",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/Envelope"
            },
            {
              "properties": {
                "data": {
                  "$ref": "#/components/schemas/EmbedSession"
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "400": {
    "$ref": "#/components/responses/BadRequest"
  },
  "403": {
    "$ref": "#/components/responses/Forbidden"
  },
  "404": {
    "description": "The document, assignment or signer was not found.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 404
                }
              }
            }
          ]
        }
      }
    }
  },
  "409": {
    "description": "The signer can not sign right now (`already_signed`, `document_not_ready`, `document_unavailable`), or the workspace has no embed origin (`embed_origins_missing`).",
    "content": {
      "application/json": {
        "schema": {
          "type": "object",
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "code": {
                  "type": "string",
                  "enum": [
                    "already_signed",
                    "document_not_ready",
                    "document_unavailable",
                    "embed_origins_missing"
                  ]
                }
              },
              "type": "object"
            }
          ]
        }
      }
    }
  },
  "429": {
    "description": "More than 30 sessions for this signer in the last hour.",
    "content": {
      "application/json": {
        "schema": {
          "allOf": [
            {
              "$ref": "#/components/schemas/ErrorEnvelope"
            },
            {
              "properties": {
                "status": {
                  "type": "integer",
                  "example": 429
                }
              }
            }
          ]
        }
      }
    }
  },
  "401": {
    "$ref": "#/components/responses/Unauthorized"
  },
  "500": {
    "$ref": "#/components/responses/ServerError"
  }
}
```

## Shared payload schemas

### `examples/AssignmentCreateCollect`

```json
{
  "summary": "Create with input fields (method: collect)",
  "value": {
    "method": "collect",
    "signers": [
      {
        "id": "61521202f665dffcef5f6b24",
        "step": 1
      },
      {
        "id": "615212039529a822e24b6913",
        "step": 2
      }
    ],
    "entries": [
      {
        "page_id": "615213ed81b071f4293b2fc2",
        "fields": [
          {
            "signer_id": "61521202f665dffcef5f6b24",
            "field_id": "6152120297080d55bdd13197",
            "display_settings": {
              "left": 69,
              "top": 282,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(185, 218, 255)"
            }
          },
          {
            "signer_id": "615212039529a822e24b6913",
            "field_id": "6152120297080d55bdd13197",
            "display_settings": {
              "left": 639,
              "top": 285,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(195, 230, 203)"
            }
          }
        ]
      }
    ]
  }
}
```

### `examples/AssignmentCreateCollectFull`

```json
{
  "summary": "Create with input fields (method: collect, with verification & notification methods)",
  "value": {
    "method": "collect",
    "signers": [
      {
        "id": "61521202f665dffcef5f6b24",
        "verification_method": "Email",
        "notification_methods": [
          "Email"
        ],
        "step": 1
      },
      {
        "id": "615212039529a822e24b6913",
        "verification_method": "Whatsapp",
        "notification_methods": [
          "Whatsapp"
        ],
        "step": 2
      }
    ],
    "entries": [
      {
        "page_id": "615213ed81b071f4293b2fc2",
        "fields": [
          {
            "signer_id": "61521202f665dffcef5f6b24",
            "field_id": "6152120297080d55bdd13197",
            "display_settings": {
              "left": 69,
              "top": 282,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(185, 218, 255)"
            }
          },
          {
            "signer_id": "615212039529a822e24b6913",
            "field_id": "6152120297080d55bdd13197",
            "display_settings": {
              "left": 639,
              "top": 285,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(195, 230, 203)"
            }
          }
        ]
      }
    ]
  }
}
```

### `examples/AssignmentCreateCollectTwoCapacities`

```json
{
  "summary": "Create with input fields, one contact signing in two capacities (method: collect)",
  "value": {
    "method": "collect",
    "signers": [
      {
        "id": "61521202f665dffcef5f6b24",
        "sign_as": "LegalRepresentative"
      },
      {
        "id": "61521202f665dffcef5f6b24",
        "sign_as": "AttorneyInFact"
      }
    ],
    "entries": [
      {
        "page_id": "615213ed81b071f4293b2fc2",
        "fields": [
          {
            "signer_id": "61521202f665dffcef5f6b24",
            "field_id": "6152120297080d55bdd13197",
            "sign_as": "LegalRepresentative",
            "display_settings": {
              "left": 69,
              "top": 282,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(185, 218, 255)"
            }
          },
          {
            "signer_id": "61521202f665dffcef5f6b24",
            "field_id": "6152120297080d55bdd13197",
            "sign_as": "AttorneyInFact",
            "display_settings": {
              "left": 639,
              "top": 285,
              "width": 421,
              "height": 45.86,
              "fontFamily": "Arial",
              "fontSize": 18,
              "backgroundColor": "rgb(185, 218, 255)"
            }
          }
        ]
      }
    ]
  }
}
```

### `examples/AssignmentCreateVirtual`

```json
{
  "summary": "Create without input (method: virtual)",
  "value": {
    "method": "virtual",
    "signers": [
      {
        "id": "615605f50e968054a5b7c9b8",
        "step": 1
      },
      {
        "id": "615605f50e968054a5b7c9b9",
        "step": 2
      }
    ]
  }
}
```

### `examples/AssignmentCreateVirtualFull`

```json
{
  "summary": "Create without input (method: virtual, with verification & notification methods)",
  "value": {
    "method": "virtual",
    "signers": [
      {
        "id": "615605f50e968054a5b7c9b8",
        "verification_method": "Email",
        "notification_methods": [
          "Email"
        ],
        "step": 1
      },
      {
        "id": "615605f50e968054a5b7c9b9",
        "verification_method": "Whatsapp",
        "notification_methods": [
          "Whatsapp"
        ],
        "step": 2
      }
    ]
  }
}
```

### `examples/AssignmentCreateVirtualTwoCapacities`

```json
{
  "summary": "Create without input, one contact signing in two capacities (method: virtual)",
  "value": {
    "method": "virtual",
    "signers": [
      {
        "id": "615605f50e968054a5b7c9b8",
        "sign_as": "LegalRepresentative"
      },
      {
        "id": "615605f50e968054a5b7c9b8",
        "sign_as": "AttorneyInFact"
      },
      {
        "id": "615605f50e968054a5b7c9b9",
        "sign_as": "Witness"
      }
    ]
  }
}
```

### `examples/AssignmentCreatedCollect`

```json
{
  "summary": "Collect assignment created",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "assignment",
      "id": "615606ef81d199996981dbce",
      "document_id": "615213edf8a58f132e1b2384",
      "created_at": "2021-09-30T18:50:23Z",
      "sender_email": "sender@example.com",
      "method": "collect",
      "expires_at": null,
      "message": null,
      "signers": [
        {
          "id": "61521202f665dffcef5f6b24",
          "full_name": "Kennith Kuphal",
          "email": "ana@example.invalid",
          "whatsapp_phone_number": null,
          "government_id": null,
          "has_accepted_terms": false,
          "completed": false,
          "notification_history": [
            {
              "event": "signature_request",
              "status": "sent",
              "error_code": null,
              "error_message": null,
              "sent_at": "2021-09-30T18:50:23Z",
              "failed_at": null
            }
          ],
          "verification_method": "Email",
          "notification_methods": [
            "Email"
          ],
          "step": 1,
          "notified": true,
          "identity_verification_status": null
        },
        {
          "id": "615212039529a822e24b6913",
          "full_name": "Sonny Bayer",
          "email": "bia@example.invalid",
          "whatsapp_phone_number": "+5548999990001",
          "government_id": null,
          "has_accepted_terms": false,
          "completed": false,
          "notification_history": [],
          "verification_method": "Whatsapp",
          "notification_methods": [
            "Whatsapp"
          ],
          "step": 2,
          "notified": false,
          "identity_verification_status": null
        }
      ],
      "copy_receivers": [],
      "items": [
        {
          "id": "615606efbb67641186c12330",
          "page": {
            "id": "615213ed81b071f4293b2fc2",
            "number": 1,
            "height": 2100,
            "width": 1275,
            "download_url": "https://api.assinafy.com.br/v1/documents/615213edf8a58f132e1b2384/pages/615213ed81b071f4293b2fc2/download"
          },
          "signer": {
            "id": "61521202f665dffcef5f6b24",
            "full_name": "Kennith Kuphal",
            "email": "ana@example.invalid",
            "whatsapp_phone_number": null,
            "government_id": null,
            "has_accepted_terms": false
          },
          "field": {
            "id": "6152120297080d55bdd13197",
            "name": "Signature",
            "type": "signature",
            "regex": null,
            "is_pre_defined": true,
            "is_active": true,
            "is_required": true,
            "is_standard": true,
            "is_read_only": false,
            "is_visible": true
          },
          "display_settings": {
            "top": 282,
            "left": 69,
            "width": 421,
            "height": 45.86,
            "fontSize": 18,
            "fontFamily": "Arial",
            "backgroundColor": "rgb(185, 218, 255)"
          },
          "value": null,
          "completed": false
        },
        {
          "id": "615606efcde1a39c9d21e30e",
          "page": {
            "id": "615213ed81b071f4293b2fc2",
            "number": 1,
            "height": 2100,
            "width": 1275,
            "download_url": "https://api.assinafy.com.br/v1/documents/615213edf8a58f132e1b2384/pages/615213ed81b071f4293b2fc2/download"
          },
          "signer": {
            "id": "615212039529a822e24b6913",
            "full_name": "Sonny Bayer",
            "email": "bia@example.invalid",
            "whatsapp_phone_number": "+5548999990001",
            "government_id": null,
            "has_accepted_terms": false
          },
          "field": {
            "id": "6152120297080d55bdd13197",
            "name": "Signature",
            "type": "signature",
            "regex": null,
            "is_pre_defined": true,
            "is_active": true,
            "is_required": true,
            "is_standard": true,
            "is_read_only": false,
            "is_visible": true
          },
          "display_settings": {
            "top": 285,
            "left": 639,
            "width": 421,
            "height": 45.86,
            "fontSize": 18,
            "fontFamily": "Arial",
            "backgroundColor": "rgb(195, 230, 203)"
          },
          "value": null,
          "completed": false
        }
      ],
      "summary": {
        "signer_count": 2,
        "completed_count": 0,
        "signers": [
          {
            "id": "61521202f665dffcef5f6b24",
            "full_name": "Kennith Kuphal",
            "email": "ana@example.invalid",
            "whatsapp_phone_number": null,
            "government_id": null,
            "has_accepted_terms": false,
            "completed": false
          },
          {
            "id": "615212039529a822e24b6913",
            "full_name": "Sonny Bayer",
            "email": "bia@example.invalid",
            "whatsapp_phone_number": "+5548999990001",
            "government_id": null,
            "has_accepted_terms": false,
            "completed": false
          }
        ]
      },
      "signing_urls": [
        {
          "signer_id": "61521202f665dffcef5f6b24",
          "url": "https://app.assinafy.com.br/sign/615213edf8a58f132e1b2384?email=tromp.deon%40kemmer.com",
          "embedded": false
        }
      ]
    }
  }
}
```

### `examples/AssignmentCreatedVirtual`

```json
{
  "summary": "Virtual assignment created",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "assignment",
      "id": "615605f8f0cc742d680c62c5",
      "document_id": "615213edf8a58f132e1b2384",
      "created_at": "2021-09-30T18:46:16Z",
      "sender_email": "sender@example.com",
      "method": "virtual",
      "expires_at": null,
      "message": null,
      "signers": [
        {
          "id": "615605f50e968054a5b7c9b8",
          "full_name": "John Dove",
          "email": "joe@example.com",
          "whatsapp_phone_number": null,
          "government_id": null,
          "has_accepted_terms": false,
          "completed": false,
          "notification_history": [
            {
              "event": "signature_request",
              "status": "sent",
              "error_code": null,
              "error_message": null,
              "sent_at": "2021-09-30T18:46:16Z",
              "failed_at": null
            }
          ],
          "verification_method": "Email",
          "notification_methods": [
            "Email"
          ],
          "step": 1,
          "notified": true,
          "identity_verification_status": null
        },
        {
          "id": "615605f50e968054a5b7c9b9",
          "full_name": "Jane Doe",
          "email": "jane@example.com",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": null,
          "has_accepted_terms": false,
          "completed": false,
          "notification_history": [],
          "verification_method": "Whatsapp",
          "notification_methods": [
            "Whatsapp"
          ],
          "step": 2,
          "notified": false,
          "identity_verification_status": null
        }
      ],
      "copy_receivers": [],
      "items": [
        {
          "id": "615605f8e4a097c44247bd8e",
          "page": null,
          "signer": {
            "id": "615605f50e968054a5b7c9b8",
            "full_name": "John Dove",
            "email": "joe@example.com",
            "whatsapp_phone_number": null,
            "government_id": null,
            "has_accepted_terms": false
          },
          "field": {
            "id": "61521202f2f86152752c6a1b",
            "name": "Virtual",
            "type": "virtual",
            "regex": null,
            "is_pre_defined": true,
            "is_active": true,
            "is_required": false,
            "is_standard": false,
            "is_read_only": false,
            "is_visible": true
          },
          "display_settings": [],
          "value": null,
          "completed": false
        },
        {
          "id": "615605f8e4a097c44247bd8f",
          "page": null,
          "signer": {
            "id": "615605f50e968054a5b7c9b9",
            "full_name": "Jane Doe",
            "email": "jane@example.com",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": null,
            "has_accepted_terms": false
          },
          "field": {
            "id": "61521202f2f86152752c6a1b",
            "name": "Virtual",
            "type": "virtual",
            "regex": null,
            "is_pre_defined": true,
            "is_active": true,
            "is_required": false,
            "is_standard": false,
            "is_read_only": false,
            "is_visible": true
          },
          "display_settings": [],
          "value": null,
          "completed": false
        }
      ],
      "summary": {
        "signer_count": 2,
        "completed_count": 0,
        "signers": [
          {
            "id": "615605f50e968054a5b7c9b8",
            "full_name": "John Dove",
            "email": "joe@example.com",
            "whatsapp_phone_number": null,
            "government_id": null,
            "has_accepted_terms": false,
            "completed": false
          },
          {
            "id": "615605f50e968054a5b7c9b9",
            "full_name": "Jane Doe",
            "email": "jane@example.com",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": null,
            "has_accepted_terms": false,
            "completed": false
          }
        ]
      },
      "signing_urls": [
        {
          "signer_id": "615605f50e968054a5b7c9b8",
          "url": "https://app.assinafy.com.br/sign/615213edf8a58f132e1b2384?email=joe%40example.com",
          "embedded": false
        }
      ]
    }
  }
}
```

### `examples/Contract`

```json
{
  "summary": "The contract terms",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract",
      "document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "status": "active",
      "counterparty_name": "Acme Ltda",
      "counterparty_taxpayer_id": "11222333000181",
      "value": 120000.5,
      "currency": "BRL",
      "start_date": "2026-11-01",
      "end_date": "2027-10-31",
      "auto_renew": true,
      "renewal_term_months": 12,
      "notice_period_days": 30,
      "term": 1,
      "owner_id": "d6zqpbyog2v3xvxerwn8la94",
      "metadata": {
        "crm_stage": "won"
      },
      "external_references": [
        {
          "system": "hubspot",
          "id": "98765"
        }
      ],
      "created_at": "2026-10-23T12:00:00Z",
      "updated_at": "2026-10-23T12:00:00Z"
    }
  }
}
```

### `examples/ContractAmendmentApplied`

```json
{
  "summary": "The amendment, applied to the parent",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract_amendment",
      "document_id": "7c3d1e2f4a5b6c7d8e9f0a1b",
      "document_name": "Aditivo 1 - Contrato de prestação de serviços.pdf",
      "parent_document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "relation_type": "amendment",
      "number": 1,
      "status": "applied",
      "document_status": "certificated",
      "apply_error": null,
      "currency": "BRL",
      "terms": {
        "value": 130000,
        "end_date": "2028-06-30"
      },
      "changes": {
        "value": {
          "from": 120000.5,
          "to": 130000
        },
        "end_date": {
          "from": "2027-10-31",
          "to": "2028-06-30"
        },
        "term": {
          "from": 1,
          "to": 2
        }
      },
      "applied_at": "2027-05-12T18:20:00Z",
      "created_at": "2027-05-10T15:00:00Z",
      "updated_at": "2027-05-12T18:20:00Z"
    }
  }
}
```

### `examples/ContractAmendmentLink`

```json
{
  "summary": "Link an aditivo that changes the value and the end date",
  "value": {
    "parent_document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
    "relation_type": "amendment",
    "value": 130000,
    "end_date": "2028-06-30"
  }
}
```

### `examples/ContractAmendmentPending`

```json
{
  "summary": "The amendment, waiting for its signature",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract_amendment",
      "document_id": "7c3d1e2f4a5b6c7d8e9f0a1b",
      "document_name": "Aditivo 1 - Contrato de prestação de serviços.pdf",
      "parent_document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "relation_type": "amendment",
      "number": null,
      "status": "pending",
      "document_status": "pending_signature",
      "apply_error": null,
      "currency": "BRL",
      "terms": {
        "value": 130000,
        "end_date": "2028-06-30"
      },
      "changes": {
        "value": {
          "from": 120000.5,
          "to": 130000
        },
        "end_date": {
          "from": "2027-10-31",
          "to": "2028-06-30"
        },
        "term": {
          "from": 1,
          "to": 2
        }
      },
      "applied_at": null,
      "created_at": "2027-05-10T15:00:00Z",
      "updated_at": "2027-05-10T15:00:00Z"
    }
  }
}
```

### `examples/ContractRenewByTerm`

```json
{
  "summary": "Renew from term 1 by the renewal term, with a new value: safe to repeat",
  "value": {
    "term": 1,
    "value": 126000
  }
}
```

### `examples/ContractRenewExplicit`

```json
{
  "summary": "Renew to a date with a new value",
  "value": {
    "end_date": "2029-06-30",
    "value": 130000
  }
}
```

### `examples/ContractRenewed`

```json
{
  "summary": "The renewed contract",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract",
      "document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "status": "active",
      "counterparty_name": "Acme Ltda",
      "counterparty_taxpayer_id": "11222333000181",
      "value": 130000,
      "currency": "BRL",
      "start_date": "2026-11-01",
      "end_date": "2029-06-30",
      "auto_renew": true,
      "renewal_term_months": 12,
      "notice_period_days": 30,
      "term": 2,
      "owner_id": "d6zqpbyog2v3xvxerwn8la94",
      "metadata": {
        "crm_stage": "won"
      },
      "external_references": [
        {
          "system": "hubspot",
          "id": "98765"
        }
      ],
      "created_at": "2026-10-23T12:00:00Z",
      "updated_at": "2027-10-15T09:30:00Z"
    }
  }
}
```

### `examples/ContractTerminate`

```json
{
  "summary": "Terminate with a reason",
  "value": {
    "reason": "Fornecedor substituído"
  }
}
```

### `examples/ContractTerminated`

```json
{
  "summary": "The terminated contract",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract",
      "document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "status": "terminated",
      "counterparty_name": "Acme Ltda",
      "counterparty_taxpayer_id": "11222333000181",
      "value": 120000.5,
      "currency": "BRL",
      "start_date": "2026-11-01",
      "end_date": "2027-10-31",
      "auto_renew": true,
      "renewal_term_months": 12,
      "notice_period_days": 30,
      "term": 1,
      "owner_id": "d6zqpbyog2v3xvxerwn8la94",
      "metadata": {
        "crm_stage": "won"
      },
      "external_references": [
        {
          "system": "hubspot",
          "id": "98765"
        }
      ],
      "created_at": "2026-10-23T12:00:00Z",
      "updated_at": "2027-03-02T14:00:00Z"
    }
  }
}
```

### `examples/ContractUpdateFull`

```json
{
  "summary": "Set every term",
  "value": {
    "status": "active",
    "counterparty_name": "Acme Ltda",
    "counterparty_taxpayer_id": "11.222.333/0001-81",
    "value": 120000.5,
    "currency": "BRL",
    "start_date": "2026-11-01",
    "end_date": "2027-10-31",
    "auto_renew": true,
    "renewal_term_months": 12,
    "notice_period_days": 30,
    "owner_id": "d6zqpbyog2v3xvxerwn8la94",
    "metadata": {
      "crm_stage": "won"
    },
    "external_references": [
      {
        "system": "hubspot",
        "id": "98765"
      }
    ]
  }
}
```

### `examples/ContractUpdatePartial`

```json
{
  "summary": "Change one term, clear another",
  "value": {
    "notice_period_days": 60,
    "counterparty_name": null
  }
}
```

### `examples/ContractUpdateReferences`

```json
{
  "summary": "Replace the external references",
  "value": {
    "external_references": [
      {
        "system": "hubspot",
        "id": "98765"
      },
      {
        "system": "erp",
        "id": "C-1042"
      }
    ]
  }
}
```

### `examples/ContractWithAmendments`

```json
{
  "summary": "The contract terms with their amendments",
  "value": {
    "status": 200,
    "message": "",
    "data": {
      "resource": "document_contract",
      "document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "status": "active",
      "counterparty_name": "Acme Ltda",
      "counterparty_taxpayer_id": "11222333000181",
      "value": 130000,
      "currency": "BRL",
      "start_date": "2026-11-01",
      "end_date": "2028-06-30",
      "auto_renew": true,
      "renewal_term_months": 12,
      "notice_period_days": 30,
      "term": 2,
      "owner_id": "d6zqpbyog2v3xvxerwn8la94",
      "metadata": {
        "crm_stage": "won"
      },
      "external_references": [
        {
          "system": "hubspot",
          "id": "98765"
        }
      ],
      "created_at": "2026-10-23T12:00:00Z",
      "updated_at": "2027-05-12T18:20:00Z",
      "amendments": [
        {
          "document_id": "7c3d1e2f4a5b6c7d8e9f0a1b",
          "document_name": "Aditivo 1 - Contrato de prestação de serviços.pdf",
          "parent_document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
          "relation_type": "amendment",
          "number": 1,
          "status": "applied",
          "document_status": "certificated",
          "apply_error": null,
          "currency": "BRL",
          "terms": {
            "value": 130000,
            "end_date": "2028-06-30"
          },
          "changes": {
            "value": {
              "from": 120000.5,
              "to": 130000
            },
            "end_date": {
              "from": "2027-10-31",
              "to": "2028-06-30"
            },
            "term": {
              "from": 1,
              "to": 2
            }
          },
          "applied_at": "2027-05-12T18:20:00Z",
          "created_at": "2027-05-10T15:00:00Z",
          "updated_at": "2027-05-12T18:20:00Z"
        }
      ]
    }
  }
}
```

### `parameters/AccountId`

```json
{
  "name": "accountId",
  "in": "path",
  "description": "Workspace account ID.",
  "required": true,
  "schema": {
    "type": "string"
  }
}
```

### `parameters/DocumentId`

```json
{
  "name": "documentId",
  "in": "path",
  "description": "Document ID.",
  "required": true,
  "schema": {
    "type": "string"
  }
}
```

### `parameters/IdempotencyKey`

```json
{
  "name": "Idempotency-Key",
  "in": "header",
  "description": "Any text, case-sensitive and new for each thing you mean to create (a UUID, say). Retrying with the same key after a lost response answers what the first request created, as it is now, and creates nothing, whatever the body says; `404` if that was deleted, and `409` with code `IdempotencyKeyInUse` if the first request is still running: try again. A key belongs to its user (and OAuth app), workspace and route, and lasts while they are a member of the workspace. A refused request leaves its key free, and an empty value counts as no key. So does any key sent with an OAuth token that lacks the resource's `read` scope.",
  "required": false,
  "schema": {
    "type": "string",
    "example": "0f8fad5b-d9cb-469f-a165-70867728950e"
  }
}
```

### `parameters/Page`

```json
{
  "name": "page",
  "in": "query",
  "description": "Page number.",
  "schema": {
    "type": "integer",
    "minimum": 1,
    "example": 1
  }
}
```

### `parameters/PerPage`

```json
{
  "name": "per-page",
  "in": "query",
  "description": "Records per page: 20 by default, at most 50; a larger value answers 50 a page.",
  "schema": {
    "type": "integer",
    "default": 20,
    "maximum": 50,
    "minimum": 1,
    "example": 25
  }
}
```

### `parameters/Search`

```json
{
  "name": "search",
  "in": "query",
  "description": "Search term.",
  "schema": {
    "type": "string"
  }
}
```

### `responses/BadRequest`

```json
{
  "description": "The request was rejected because of its current state or invalid input.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 400
              },
              "message": {
                "type": "string",
                "example": "The request could not be processed."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/ContractChanged`

```json
{
  "description": "The write sent the `updated_at` it read the contract (or the amendment link) with, and the contract changed since: by another user, an integration or the hourly run. Nothing was written. Read it again, check the change still applies, and send it with the new `updated_at`.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 409
              },
              "message": {
                "type": "string",
                "example": "The contract changed after it was read; read it again and resend the change."
              },
              "code": {
                "type": "string",
                "enum": [
                  "ContractChanged"
                ],
                "example": "ContractChanged"
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 409,
        "message": "The contract changed after it was read; read it again and resend the change.",
        "code": "ContractChanged"
      }
    }
  }
}
```

### `responses/ContractInputError`

```json
{
  "description": "The request breaks a contract rule. `errors` has one entry per problem found: the `field` as sent (`null` when the request as a whole is refused), a stable `code` to translate, and the `message` in the platform's language; `message` at the top is the first entry's. The contract's own rules on the terms, and the external references' items, report every field that breaks one, an entry per field (its first problem); the other checks (the body, its fields, the contract's state, a renewal's or a link's conditions) stop at the first problem they find.\n\n| Code | Field | Refused when |\n|------|-------|--------------|\n| `InvalidBody` | — | The body is not a JSON object (a list, a bare value), or a `PUT` of contract terms sends no attribute. |\n| `UnknownField` | the attribute | The endpoint does not take the attribute; one entry per attribute. |\n| `NotSingleValue` | the attribute | On a `PUT` of contract terms, a list sent for a term that takes one value (every term but `metadata` and `external_references`). On a link, an empty list answers it too, except a renewal's `end_date` (`InvalidDate`); any other list answers the term's own code. |\n| `Required` | `parent_document_id`, `relation_type`, `external_references[i].system`, `external_references[i].id` | A first link without `parent_document_id` (a pending link that was removed meanwhile) or `relation_type`; an `external_references` item without `system` or `id` (`i` is its place in the list sent, from 0). |\n| `Invalid` | the field | The value is not of the field's type or form: `status` not one of the four; `currency` not three letters; `auto_renew` not a boolean; `owner_id` not a user id; `value` not a number; `counterparty_name` holding HTML; `metadata` not an object; `external_references` not a list, an item's `system` (`external_references[i].system`) with characters other than letters, digits, `_`, `-` and `.`, or its `id` (`external_references[i].id`) with an emoji or another 4-byte character; `parent_document_id` not text; `relation_type` not `amendment`, `renewal` or `termination`; `term` not a whole number from 1; `reason` not text. On the list: a filter sent as a list, a `status` not one of the four, `ending_within_days` not a whole number. |\n| `TooSmall`, `TooBig` | the field | `value` below 0 or above 9999999999999.99; `renewal_term_months` outside 1 to 600; `notice_period_days` (and the list's `ending_within_days`) outside 0 to 3650. |\n| `TooLong` | the field | `counterparty_name` over 255 characters, counting each emoji as stored (several characters); `counterparty_taxpayer_id` over 20; `reason` over 500; `external_references[i].system` over 64 or `external_references[i].id` over 255. |\n| `TooMany` | `external_references` | More than 20 items. |\n| `TooManyDecimals` | `value` | More than two decimal places. |\n| `InvalidDate` | `start_date`, `end_date`, `updated_at`; the list's `end_date_from`, `end_date_to` | Not a date as `YYYY-MM-DD` (an impossible one such as `2026-02-30` included); `updated_at` not a date and time as the API writes it (`2026-10-23T12:00:00Z`, or with an offset). |\n| `DateTooEarly` | `start_date`, `end_date` | Before the year 1000. |\n| `DateTooLate` | `end_date` | A renewal by the term would pass 9999-12-31. |\n| `EndBeforeStart` | `end_date` | Before `start_date`. |\n| `InvalidTaxpayerId` | `counterparty_taxpayer_id` | Not a valid CPF or CNPJ (formatted or not). |\n| `NotAMember` | `owner_id` | Not an active member of the workspace. |\n| `TooManyKeys` | `metadata` | More than 50 keys. |\n| `InvalidKey` | `metadata` | A key that is not 1 to 40 letters, digits, `_`, `-` or `.`. |\n| `InvalidValue` | `metadata` | A value that is not plain text of at most 500 characters. |\n| `NumberUnderDateKey` | `metadata` | A number under a key ending in `_at`, or `stuck_since`: those keys hold text only. |\n| `ListKeys` | `metadata` | Keys `0`, `1`, `2`…, which would read back as a list. |\n| `DuplicateReference` | `external_references` | Two items the database takes for one (accents, `ß` and `ss`); items equal case aside are merged, not refused. |\n| `StatusNotSettable` | `status` | A tracked contract sent `expired` or `terminated`, or a closed one sent `draft` or `active`: a contract is closed by terminating it and reopened by renewing it. |\n| `CannotReturnToDraft` | `status` | An `active` contract sent `draft`. |\n| `ExpiredNeedsPastEndDate` | `end_date` | New terms with status `expired` and no `end_date` before today. |\n| `TerminatedNeedsEndDate` | `end_date` | New terms with status `terminated` and no `end_date`. |\n| `UnsignableDocument` | — | New terms, or a first link, on a cancelled, declined or expired document. Terms or a link already on one stay editable. |\n| `DocumentIsAmendment` | — | Terms of its own for a document linked as an amendment: its terms are the changes it makes. |\n| `DocumentHasOwnTerms` | — | A link for a document that tracks a contract of its own: a document is a contract or an amendment, never both. |\n| `ParentHasNoTerms` | `parent_document_id` | The parent named has no contract terms, nor amends a contract that has. |\n| `ParentTerminated` | `parent_document_id` | The parent contract is terminated. |\n| `NoTermChanged` | — | An `amendment` that changes no term, also by dropping its last one. A `renewal` or `termination` may change none. |\n| `TermNotAllowed` | the term | A term the relation type cannot change: a `renewal` changes only `end_date` and `value`, a `termination` only `end_date`. |\n| `AmendmentApplied` | — | The amendment applied when its document was signed and can no longer change. |\n| `TermOrEndDateRequired` | — | A renewal sends neither `term` nor `end_date`. |\n| `TermMismatch` | `term` | Not the contract's current term: the renewal already happened. |\n| `ContractTerminated` | — | A renewal of a terminated contract. |\n| `EndDateRequired` | `end_date` | A renewal by the term, or a `renewal` link without `end_date`, of a contract without an end date. |\n| `EndDateNotAfterCurrent` | `end_date` | A renewal, or a `renewal` link, to a date not after the current end date. |\n| `AlreadyTerminated` | — | A termination of a contract already terminated. |\n\nA body that is not valid JSON is refused before it reaches these endpoints, with the platform's `400` and no `errors`. A link is also checked against what applying it today would give the parent, so a delta the contract would refuse comes back with the contract's own codes.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 400
              },
              "message": {
                "description": "The first entry's message.",
                "type": "string",
                "example": "value must be no less than 0."
              },
              "errors": {
                "type": "array",
                "items": {
                  "required": [
                    "field",
                    "code",
                    "message"
                  ],
                  "properties": {
                    "field": {
                      "description": "The attribute or filter as sent; `null` when the request as a whole is refused.",
                      "type": [
                        "string",
                        "null"
                      ],
                      "example": "value"
                    },
                    "code": {
                      "description": "Stable, in English, one of the codes above.",
                      "type": "string",
                      "example": "TooSmall"
                    },
                    "message": {
                      "description": "In the platform's language.",
                      "type": "string",
                      "example": "value must be no less than 0."
                    }
                  },
                  "type": "object"
                }
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 400,
        "message": "value must be no less than 0.",
        "errors": [
          {
            "field": "value",
            "code": "TooSmall",
            "message": "value must be no less than 0."
          },
          {
            "field": "currency",
            "code": "Invalid",
            "message": "currency is invalid."
          }
        ]
      }
    }
  }
}
```

### `responses/ContractPlanRestricted`

```json
{
  "description": "Contract tracking is not available to the workspace (`PlanRestricted`): its current subscription lacks it (a custom contract that leaves it out, or an administrator's removal), or it is turned off for the whole service. It comes with every standard plan, the free plan too. A `read_only` member or another role refusal answers `403` too, without a `code`; a deactivated membership's carries `InactiveWorkspaceMember`, and an OAuth app's token without `documents:write` `InsufficientScope`.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 403
              },
              "message": {
                "type": "string",
                "example": "Contract tracking is not available for your current plan."
              },
              "code": {
                "type": "string",
                "enum": [
                  "PlanRestricted",
                  "InactiveWorkspaceMember",
                  "InsufficientScope"
                ],
                "example": "PlanRestricted"
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 403,
        "message": "Contract tracking is not available for your current plan.",
        "code": "PlanRestricted"
      }
    }
  }
}
```


### `responses/EnvelopesFeatureForbidden`

```json
{
  "description": "The workspace's plan lacks the Envelopes feature, a signer's method or embedded signing, for an `allow_handoff` sent, that option, or, for a `reminder` sent, automatic reminders (`PlanRestricted`); a free workspace exceeds its signer limit (`FreePlanSignerLimit`); or an OAuth app's token lacks `documents:write` (`InsufficientScope`). Also a `read_only` member, a member deactivated in the workspace (`InactiveWorkspaceMember`), a workspace scheduled for deletion, or an OAuth token of another workspace.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 403
              },
              "code": {
                "type": "string",
                "enum": [
                  "PlanRestricted",
                  "FreePlanSignerLimit",
                  "InsufficientScope",
                  "InactiveWorkspaceMember"
                ]
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/Forbidden`

```json
{
  "description": "Authenticated but not allowed to perform this action: for example, the member's role does not reach it (an owner's route, or most changes for a `read_only` member), the membership is deactivated, or an OAuth app's token lacks the scope (`InsufficientScope`) or may not reach the route.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 403
              },
              "message": {
                "type": "string",
                "example": "You are not allowed to perform this action."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/IdempotencyKeyInUse`

```json
{
  "description": "Another request with this `Idempotency-Key` is still running (`IdempotencyKeyInUse`): try again in a moment.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 409
              },
              "message": {
                "type": "string",
                "example": "A request with this Idempotency-Key is still running; try again in a moment."
              },
              "code": {
                "type": "string",
                "example": "IdempotencyKeyInUse"
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/NoContractTerms`

```json
{
  "description": "The document is not in the workspace (`Document not found.`), or carries no contract terms (on a read: neither its own nor those of a contract it amends whose document still exists). Only the second has a `code`, `NoContractTerms`, so a document without terms can be told from one that is not there.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 404
              },
              "message": {
                "type": "string",
                "example": "This document has no contract terms."
              },
              "code": {
                "description": "Present only when the document is in the workspace but carries no contract terms.",
                "type": "string",
                "enum": [
                  "NoContractTerms"
                ],
                "example": "NoContractTerms"
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 404,
        "message": "This document has no contract terms.",
        "code": "NoContractTerms"
      }
    }
  }
}
```

### `responses/NotFound`

```json
{
  "description": "The requested resource does not exist.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 404
              },
              "message": {
                "type": "string",
                "example": "The requested resource was not found."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/ServerError`

```json
{
  "description": "Unexpected server error.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 500
              },
              "message": {
                "type": "string",
                "example": "An unexpected error occurred."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/SignerAccessClosed`

```json
{
  "description": "With a signer access code: the code is closed, because its signer finished (for a document of an envelope, every document of it they are on) more than 30 minutes ago. It still shows the signer's status and asks for the certified copy (`GET /v1/sign`).",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 410
              },
              "message": {
                "type": "string",
                "example": "This signing link is closed. The signed document can be sent again from the signing page."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/SignerStepPending`

```json
{
  "description": "With a signer access code: the signer's step has not started yet (sequential signing).",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 400
              },
              "message": {
                "type": "string",
                "example": "This signer is in a pending step and has not been notified yet."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `responses/Unauthorized`

```json
{
  "description": "Missing or invalid credentials.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 401
              },
              "message": {
                "type": "string",
                "example": "Your request was made with invalid credentials."
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 401,
        "data": null,
        "message": "Your request was made with invalid credentials."
      }
    }
  }
}
```

### `responses/ValidationError`

```json
{
  "description": "One or more fields failed validation.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 400
              },
              "message": {
                "type": "string",
                "example": "One or more fields failed validation."
              }
            },
            "type": "object"
          }
        ]
      },
      "example": {
        "status": 400,
        "data": null,
        "message": "Full Name cannot be blank.",
        "errors": [
          {
            "field": "full_name",
            "code": "Required",
            "message": "Full Name cannot be blank."
          }
        ]
      }
    }
  }
}
```

### `responses/WorkspaceNotFound`

```json
{
  "description": "The workspace does not exist.",
  "content": {
    "application/json": {
      "schema": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/ErrorEnvelope"
          },
          {
            "properties": {
              "status": {
                "type": "integer",
                "example": 404
              },
              "message": {
                "type": "string",
                "example": "Account not found."
              }
            },
            "type": "object"
          }
        ]
      }
    }
  }
}
```

### `schemas/Account`

```json
{
  "description": "A workspace account (organization).",
  "properties": {
    "resource": {
      "type": "string",
      "example": "account"
    },
    "id": {
      "type": "string",
      "example": "6401df46d6a6b0c692d9ec49"
    },
    "name": {
      "type": "string",
      "example": "Acme Inc."
    },
    "primary_color": {
      "type": [
        "string",
        "null"
      ],
      "example": "aabbcc"
    },
    "secondary_color": {
      "type": [
        "string",
        "null"
      ],
      "example": "112233"
    },
    "notification_sender_type": {
      "type": "string",
      "enum": [
        "User",
        "Account"
      ],
      "example": "User"
    },
    "require_mfa": {
      "description": "Whether the workspace requires two-factor authentication of its members' logins in the dashboard and in Assinafy's own apps (an owner's setting: `PUT /v1/accounts/{accountId}`). API keys and other applications' OAuth tokens are not affected.",
      "type": "boolean",
      "example": false
    },
    "roles": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "example": [
        "owner"
      ]
    },
    "is_delete_allowed": {
      "type": "boolean",
      "example": true
    },
    "limits": {
      "description": "Limits of the workspace's current plan. Returned only by `GET /v1/accounts/{accountId}`, not in account lists. More keys may be added.",
      "properties": {
        "webhook_endpoints": {
          "description": "How many webhook endpoints the workspace can have: `1`, or `3` with the Multiple Webhooks feature. Creating one past the limit returns `403`.",
          "type": "integer",
          "example": 1
        }
      },
      "type": "object"
    },
    "signing_features": {
      "description": "Only with `?expand=signing_features` on `GET /v1/accounts/{accountId}`: which signing features the workspace's subscription includes now (its plan's and any granted to it), so a client offers only the identity checks, notices, embedded signing and teams it can use. `DigitalCertificate` and `VerificationIdDocumentFaceMatchBasic` gate the `DigitalCertificate` and `IdDocumentFaceMatchBasic` verification methods, `WhatsappNotification` the `Whatsapp` notification method (and so the `Whatsapp` verification method). `false` means creating an assignment, or a document from a template, with that method (or estimating its cost) answers `403`. `Embed` gates embedded signing: with `false`, the embed origins endpoints, `\"embedded\": true` on a signer and minting an embed session answer `403` with code `PlanRestricted`. `true` is not a promise: credits, the assignment's own rules (a `DigitalCertificate` signer needs a `virtual` assignment) and a change of plan still apply. Requires the `account:read` OAuth scope.",
      "required": [
        "DigitalCertificate",
        "VerificationIdDocumentFaceMatchBasic",
        "WhatsappNotification",
        "Embed",
        "Teams"
      ],
      "properties": {
        "DigitalCertificate": {
          "description": "Signing with the signer's own ICP-Brasil certificate.",
          "type": "boolean",
          "example": true
        },
        "VerificationIdDocumentFaceMatchBasic": {
          "description": "Identity check by ID document and face match.",
          "type": "boolean",
          "example": false
        },
        "WhatsappNotification": {
          "description": "Sending signature requests by WhatsApp.",
          "type": "boolean",
          "example": true
        },
        "Embed": {
          "description": "Embedded signing: the signing screen inside your own app (see **Embedded Signing Guide**).",
          "type": "boolean",
          "example": false
        },
        "Teams": {
          "description": "Teams (see **Teams**): without it, creating or changing a team, adding members and filing under one answer `403` with code `PlanRestricted`.",
          "type": "boolean",
          "example": false
        }
      },
      "type": "object"
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-06-03T03:54:16Z"
    }
  },
  "type": "object"
}
```

### `schemas/Assignment`

```json
{
  "description": "A request for signers to sign a document.",
  "properties": {
    "resource": {
      "type": "string",
      "example": "assignment"
    },
    "id": {
      "type": "string",
      "example": "615606ef81d199996981dbce"
    },
    "document_id": {
      "description": "The document this assignment belongs to. `null` only if the document was deleted.",
      "type": [
        "string",
        "null"
      ],
      "example": "615601fab04c0a3147bb1246"
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-06-03T03:54:16Z"
    },
    "sender_email": {
      "description": "Email of the user who sent the document; null once that user has deleted their account.",
      "type": [
        "string",
        "null"
      ],
      "format": "email",
      "example": "sender@example.com"
    },
    "method": {
      "type": "string",
      "enum": [
        "virtual",
        "collect"
      ],
      "example": "virtual"
    },
    "expires_at": {
      "type": [
        "string",
        "null"
      ],
      "format": "date-time",
      "example": null
    },
    "message": {
      "type": [
        "string",
        "null"
      ]
    },
    "signers": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/AssignmentSigner"
      }
    },
    "copy_receivers": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/Signer"
      }
    },
    "items": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/AssignmentItem"
      }
    },
    "summary": {
      "$ref": "#/components/schemas/AssignmentSummary"
    },
    "signing_urls": {
      "description": "Left out for a read-only member and in what a signer reads.",
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/SigningUrl"
      }
    },
    "hide_signers": {
      "description": "Only on an assignment sent with `hide_signers`: its signers are hidden from each other. A signer's code then reads only their own entries in `signers`, `copy_receivers` and `summary.signers`.",
      "type": "boolean",
      "enum": [
        true
      ]
    },
    "hide_signer_count": {
      "description": "Only on an assignment sent with `hide_signer_count`: a signer's code reads a `summary` that counts only them and a `step` of 1.",
      "type": "boolean",
      "enum": [
        true
      ]
    }
  },
  "type": "object"
}
```

### `schemas/AssignmentItem`

```json
{
  "properties": {
    "id": {
      "type": "string"
    },
    "page": {
      "oneOf": [
        {
          "$ref": "#/components/schemas/DocumentPage"
        },
        {
          "type": "null"
        }
      ]
    },
    "signer": {
      "description": "Signer responsible for this item; `null` once their contact is deleted.",
      "oneOf": [
        {
          "$ref": "#/components/schemas/Signer"
        },
        {
          "type": "null"
        }
      ]
    },
    "field": {
      "description": "Field definition associated with the item, with the name and required flag the document was sent with (`field_name` and `field_required` on Create assignment), when it was.",
      "oneOf": [
        {
          "$ref": "#/components/schemas/Field"
        },
        {
          "type": "null"
        }
      ]
    },
    "field_name": {
      "description": "The name this document gave the field, already in `field.name`; `null` when it has the field's own name.",
      "type": [
        "string",
        "null"
      ]
    },
    "display_settings": {
      "$ref": "#/components/schemas/StoredDisplaySettings"
    },
    "value": {
      "$ref": "#/components/schemas/FieldValue",
      "description": "Captured value when completed, as the signer's page sent it; `null` until then. Text for most fields, a boolean for a `checkbox`; a number stays one when sent as one, and only a `signature` or `initial` can hold a list or an object. A signature date the API fills in is its text, and a `virtual` signature reads `SIGNED`."
    },
    "completed": {
      "type": "boolean"
    }
  },
  "type": "object"
}
```

### `schemas/AssignmentSigner`

```json
{
  "description": "A signer within an assignment: the base Signer plus per-assignment verification/notification details.",
  "type": "object",
  "allOf": [
    {
      "$ref": "#/components/schemas/Signer"
    },
    {
      "properties": {
        "verification_method": {
          "type": [
            "string",
            "null"
          ],
          "example": "Email"
        },
        "notification_methods": {
          "type": [
            "array",
            "null"
          ],
          "items": {
            "type": "string"
          },
          "example": [
            "Email"
          ]
        },
        "step": {
          "description": "Sequential signing step (defaults to 1).",
          "type": [
            "integer",
            "null"
          ],
          "example": 1
        },
        "notified": {
          "type": [
            "boolean",
            "null"
          ]
        },
        "identity_verification_status": {
          "description": "Latest identity-document verification status; `InReview` means the account must decide it before the document can be certificated.",
          "type": [
            "string",
            "null"
          ],
          "enum": [
            "Pending",
            "InReview",
            "Approved",
            "Declined",
            "Expired",
            "Abandoned",
            null
          ],
          "example": "InReview"
        },
        "completed": {
          "description": "Only present in account-owner contexts.",
          "type": [
            "boolean",
            "null"
          ]
        },
        "notification_history": {
          "description": "Per-channel delivery history for this signer (email + WhatsApp), most-recent send order.",
          "type": [
            "array",
            "null"
          ],
          "items": {
            "$ref": "#/components/schemas/NotificationHistoryEntry"
          }
        }
      },
      "type": "object"
    }
  ]
}
```

### `schemas/AssignmentSummary`

```json
{
  "properties": {
    "signer_count": {
      "type": "integer"
    },
    "completed_count": {
      "type": "integer"
    },
    "signers": {
      "type": "array",
      "items": {
        "type": "object",
        "allOf": [
          {
            "$ref": "#/components/schemas/Signer"
          },
          {
            "properties": {
              "completed": {
                "description": "Whether the signer has finished signing.",
                "type": "boolean"
              }
            },
            "type": "object"
          }
        ]
      }
    }
  },
  "type": "object"
}
```

### `schemas/CostEstimate`

```json
{
  "description": "Cost breakdown for an assignment plus current account balances. `credits` is the sum of `breakdown` (notifications, digital-certificate signatures and identity checks). `total_credits` is what the send will take from the credit balance: `credits`, plus `extra_document_cost` when `needs_extra_document` is true. The extra document is not a `breakdown` line.",
  "required": [
    "documents",
    "credits",
    "needs_extra_document",
    "extra_document_cost",
    "total_credits",
    "breakdown",
    "document_balance",
    "credit_balance",
    "has_sufficient_resources",
    "blocking_reason",
    "message"
  ],
  "properties": {
    "documents": {
      "description": "Documents consumed: 1, for an assignment as for an envelope, whatever its documents.",
      "type": "integer",
      "example": 1
    },
    "credits": {
      "description": "Sum of the `breakdown` costs: notifications, digital-certificate signatures and identity checks. Does not include the extra document.",
      "type": "number",
      "example": 0.9
    },
    "needs_extra_document": {
      "description": "True when the plan's document allowance is exhausted and an extra document will be charged from credits.",
      "type": "boolean",
      "example": true
    },
    "extra_document_cost": {
      "description": "Credits for one extra document. Charged only when `needs_extra_document` is true.",
      "type": "number",
      "example": 1
    },
    "total_credits": {
      "description": "Credits the send will consume: `credits`, plus `extra_document_cost` when `needs_extra_document` is true.",
      "type": "number",
      "example": 1.9
    },
    "breakdown": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/CostEstimateBreakdownItem"
      }
    },
    "document_balance": {
      "description": "Documents left in the plan. `null` when the account's documents are not limited.",
      "type": [
        "number",
        "null"
      ],
      "example": 0
    },
    "credit_balance": {
      "description": "Credits available. `null` when the account's credits are not limited.",
      "type": [
        "number",
        "null"
      ],
      "example": 10
    },
    "has_sufficient_resources": {
      "description": "Whether creating it would pass its balance checks now: the checks creation itself makes, so a contract that allows overage passes with a low `document_balance` or `credit_balance`.",
      "type": "boolean",
      "example": true
    },
    "blocking_reason": {
      "type": [
        "string",
        "null"
      ],
      "enum": [
        "PendingPayment",
        "InsufficientDocuments",
        "InsufficientCredits",
        null
      ],
      "example": null
    },
    "message": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "type": "object"
}
```

### `schemas/CostEstimateBreakdownItem`

```json
{
  "properties": {
    "code": {
      "type": "string",
      "example": "NotificationWhatsapp"
    },
    "name": {
      "type": "string",
      "example": "Whatsapp Notification"
    },
    "cost": {
      "type": "number",
      "example": 0.9
    },
    "quantity": {
      "type": "integer",
      "example": 2
    },
    "unit_cost": {
      "type": "number",
      "example": 0.45
    }
  },
  "type": "object"
}
```

### `schemas/DisplaySettings`

```json
{
  "description": "A field placement rectangle on a document page. Geometry values are pixels in Assinafy's 150-DPI page image, measured from the upper-left corner. Clients must keep the rectangle within the selected page's width and height; the API does not clamp out-of-bounds values. Send it as an object: text holding a JSON object is read as that object, and any other text (a list, a number, other text, or an object whose `left`, `top`, `width`, `height` or `fontSize` is too large to stamp: `1e400` as a number or as text, or values whose sum overflows) answers `400` (`Give display_settings as an object.`).",
  "required": [
    "left",
    "top",
    "width",
    "height",
    "fontSize"
  ],
  "properties": {
    "left": {
      "description": "Horizontal distance from the page's left edge, in page-image pixels.",
      "type": "number",
      "format": "float",
      "minimum": 0,
      "example": 69
    },
    "top": {
      "description": "Vertical distance from the page's top edge, in page-image pixels.",
      "type": "number",
      "format": "float",
      "minimum": 0,
      "example": 282
    },
    "width": {
      "description": "Width of the placement rectangle, in page-image pixels.",
      "type": "number",
      "format": "float",
      "exclusiveMinimum": 0,
      "example": 421
    },
    "height": {
      "description": "Height of the placement rectangle, in page-image pixels.",
      "type": "number",
      "format": "float",
      "exclusiveMinimum": 0,
      "example": 45.86
    },
    "fontFamily": {
      "description": "Font-family presentation metadata.",
      "type": "string",
      "example": "Arial"
    },
    "fontSize": {
      "description": "Font size in the 150-DPI page-image coordinate system.",
      "type": "number",
      "format": "float",
      "exclusiveMinimum": 0,
      "example": 22
    },
    "backgroundColor": {
      "description": "CSS-compatible background-color presentation metadata.",
      "type": "string",
      "example": "#D5EBFF"
    }
  },
  "type": "object"
}
```

### `schemas/Document`

```json
{
  "description": "A document and its current lifecycle state.",
  "properties": {
    "resource": {
      "description": "Present in single-resource responses.",
      "type": "string",
      "example": "document"
    },
    "id": {
      "type": "string",
      "example": "615601fab04c0a3147bb1246"
    },
    "account_id": {
      "type": "string",
      "example": "d199996981dbd199996981db"
    },
    "template_id": {
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "team_id": {
      "description": "The team the document is filed under; `null` when everyone in the workspace sees it. Left out for a signer's access code.",
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "name": {
      "type": "string",
      "example": "document.pdf"
    },
    "status": {
      "description": "Status code — see GET /v1/documents/statuses.",
      "type": "string",
      "example": "metadata_ready"
    },
    "artifacts": {
      "description": "Artifact download URLs keyed by name. Always `original`, plus `thumbnail` once one exists. A certificated document also carries `certificated`, `certificate-page` and `bundle`, and `pades` when it was signed with a digital certificate — the PAdES version holds the signers' ICP-Brasil signatures, which certification flattens out of the certificated PDF.",
      "required": [
        "original"
      ],
      "properties": {
        "original": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/download/original"
        },
        "thumbnail": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/thumbnail"
        },
        "certificated": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/download/certificated"
        },
        "certificate-page": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/download/certificate-page"
        },
        "pades": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/download/pades"
        },
        "bundle": {
          "type": "string",
          "format": "uri",
          "example": "https://api.assinafy.com.br/v1/documents/doc1/download/bundle"
        }
      },
      "type": "object"
    },
    "is_closed": {
      "type": "boolean",
      "example": false
    },
    "signing_url": {
      "type": "string",
      "example": "https://app.assinafy.com.br/sign/doc1"
    },
    "verification_code": {
      "description": "The code printed on the certificate page. Anyone can check it with `GET /v1/documents/{verification_code}/verify` or on `verification_url`. `null` until the document is `certificated`, and on documents certificated before verification codes existed.",
      "type": [
        "string",
        "null"
      ],
      "example": "A3F1C9E07B2D4E8F9A6C5B1D0E7F3A2C9B8D4E6FA1B2C3D4E5F60718293A4B5C"
    },
    "verification_url": {
      "description": "The public verification page for this document. `null` until the document is `certificated`.",
      "type": [
        "string",
        "null"
      ],
      "format": "uri",
      "example": "https://www.assinafy.com.br/verificador/A3F1C9E07B2D4E8F9A6C5B1D0E7F3A2C9B8D4E6FA1B2C3D4E5F60718293A4B5C"
    },
    "decline_reason": {
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "declined_by": {
      "oneOf": [
        {
          "$ref": "#/components/schemas/Signer"
        },
        {
          "type": "null"
        }
      ]
    },
    "tags": {
      "description": "The workspace's labels on the document. Always empty when the signer reads it with their code.",
      "type": "array",
      "items": {
        "properties": {
          "id": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "color": {
            "description": "6-char hex without leading #.",
            "type": [
              "string",
              "null"
            ],
            "example": "ff8800"
          }
        },
        "type": "object"
      }
    },
    "assignment": {
      "description": "The document's assignment, or `null` before one is created. The server decides when it is included, whatever `expand` the request sends: the document list, `GET /v1/documents/{documentId}`, the signer's document list and document creation from a template always include it; `/documents/search` and the upload response never do. Only the rename, cancel and team-move responses follow `?expand=assignment`.",
      "oneOf": [
        {
          "$ref": "#/components/schemas/Assignment"
        },
        {
          "type": "null"
        }
      ]
    },
    "pages": {
      "description": "The document's pages. Included on the same responses as `assignment`, and also on the upload response.",
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/DocumentPage"
      }
    },
    "awaiting_certification": {
      "description": "Only on `GET /v1/accounts/{accountId}/documents/search?expand=awaiting_certification`, not in other document lists or webhooks: whether everyone has signed and the document only waits to be certificated. Its `status` is still `pending_signature` then, and becomes `certificating` when the certification starts.",
      "type": "boolean",
      "example": false
    },
    "envelope_id": {
      "description": "Only on `GET /v1/documents/{documentId}?expand=envelope_id` read by the workspace, not in document lists or webhooks, so their payloads keep their shape: the envelope this document is in, or `null` for a document sent on its own, taken out of its envelope, or whose envelope was deleted.",
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "envelope": {
      "description": "Only on `GET /v1/documents/{documentId}?expand=envelope` read by the workspace and `GET /v1/sign?expand=envelope` or `GET /v1/signers/{signerId}/document?expand=envelope` read with the signer's code, not in document lists or webhooks: the envelope this document is in, or `null` for a document sent on its own, taken out of its envelope, or whose envelope was deleted. The signer's reads name the envelope their code belongs to even when the code's own document was taken out, since the code still reaches the rest.",
      "required": [
        "id",
        "name"
      ],
      "properties": {
        "id": {
          "type": "string",
          "example": "fe1c140cb49b79f940aab95fddd"
        },
        "name": {
          "type": "string",
          "example": "Contrato de prestação de serviços"
        }
      },
      "type": [
        "object",
        "null"
      ]
    },
    "has_contract": {
      "description": "Only on `GET /v1/documents/{documentId}` read by the workspace, while the environment has contract tracking on: not with a signer's access code, not in document lists or webhooks, and left out when the lookup fails, so a missing key means unknown. Whether `GET /v1/accounts/{accountId}/documents/{documentId}/contract` answers with contract terms, the document's own or those of a contract it amends whose document still exists, so a page can lay out the contract section before reading it.",
      "type": "boolean",
      "example": true
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-06-03T03:54:16Z"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-06-03T03:54:16Z"
    }
  },
  "type": "object"
}
```

### `schemas/DocumentContract`

```json
{
  "description": "The contract terms tracked on a document. Every key below is always present, `null` when it holds no value, except `resource`, `document` and `amendments`, which depend on the response.",
  "required": [
    "document_id",
    "status",
    "counterparty_name",
    "counterparty_taxpayer_id",
    "value",
    "currency",
    "start_date",
    "end_date",
    "auto_renew",
    "renewal_term_months",
    "notice_period_days",
    "term",
    "owner_id",
    "metadata",
    "external_references",
    "created_at",
    "updated_at"
  ],
  "properties": {
    "resource": {
      "description": "On a response that is this contract alone; list items carry none.",
      "type": "string",
      "example": "document_contract"
    },
    "document_id": {
      "type": "string",
      "example": "66b2f0e1c3a4d5e6f7a8b9c0"
    },
    "status": {
      "type": "string",
      "enum": [
        "draft",
        "active",
        "expired",
        "terminated"
      ],
      "example": "active"
    },
    "counterparty_name": {
      "type": [
        "string",
        "null"
      ],
      "example": "Acme Ltda"
    },
    "counterparty_taxpayer_id": {
      "description": "CPF or CNPJ, digits only.",
      "type": [
        "string",
        "null"
      ],
      "example": "11222333000181"
    },
    "value": {
      "description": "Two decimal places at most.",
      "type": [
        "number",
        "null"
      ],
      "example": 120000.5
    },
    "currency": {
      "description": "ISO 4217 code; `BRL` when a value is sent without one.",
      "type": [
        "string",
        "null"
      ],
      "example": "BRL"
    },
    "start_date": {
      "type": [
        "string",
        "null"
      ],
      "format": "date",
      "example": "2026-11-01"
    },
    "end_date": {
      "type": [
        "string",
        "null"
      ],
      "format": "date",
      "example": "2027-10-31"
    },
    "auto_renew": {
      "type": "boolean",
      "example": true
    },
    "renewal_term_months": {
      "type": [
        "integer",
        "null"
      ],
      "example": 12
    },
    "notice_period_days": {
      "type": [
        "integer",
        "null"
      ],
      "example": 30
    },
    "term": {
      "description": "Starts at 1; steps on every renewal, and when `end_date` is set for the first time on stored terms or moved later, except by a termination.",
      "type": "integer",
      "example": 1
    },
    "owner_id": {
      "description": "ID of the workspace member who owns the contract. When the owner is no longer a member of the workspace (removed, left, or deleted with their account), the hourly run hands the contract to the first owner who is still an active member, or leaves it without one; an inactive member stays the owner. The contract's e-mails (renewal notice, expiring, expired, renewed) go to the first of the owner and the document's creator who is an active member, as that member's notification preferences allow.",
      "type": [
        "string",
        "null"
      ],
      "example": "d6zqpbyog2v3xvxerwn8la94"
    },
    "metadata": {
      "description": "Up to 50 keys of your own, each holding text of at most 500 characters; `null` when there are none. Values come back exactly as sent. A key ending in `_at`, or `stuck_since`, cannot hold a number.",
      "type": [
        "object",
        "null"
      ],
      "example": {
        "crm_stage": "won"
      },
      "additionalProperties": {
        "type": "string"
      }
    },
    "external_references": {
      "description": "IDs outside systems use for this contract, ordered by system and id (the answer to a write that sends them lists them in the order sent); `[]` when there are none.",
      "type": "array",
      "items": {
        "required": [
          "system",
          "id"
        ],
        "properties": {
          "system": {
            "type": "string",
            "example": "hubspot"
          },
          "id": {
            "type": "string",
            "example": "98765"
          }
        },
        "type": "object"
      }
    },
    "document": {
      "$ref": "#/components/schemas/Document",
      "description": "Only with `expand=document`: the document the terms are tracked on."
    },
    "amendments": {
      "description": "Only on the contract read and the related read (`GET …/contract`, `GET …/contract/related`), never on the list or on the answer to a write, renewal or termination: the documents that amend, renew or terminate this contract, the applied ones first by `number`, then the pending ones. Those of a team the member does not see are left out.",
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/DocumentContractAmendment"
      }
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-23T12:00:00Z"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-23T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/DocumentContractAmendment`

```json
{
  "description": "A document that amends, renews or terminates a contract: its link and the terms it changes. The parent's terms take the delta once this document is certificated; until then the parent is untouched. Every key below is always present, `null` when it holds no value, except `resource`.",
  "required": [
    "document_id",
    "document_name",
    "parent_document_id",
    "relation_type",
    "number",
    "status",
    "document_status",
    "apply_error",
    "currency",
    "terms",
    "changes",
    "applied_at",
    "created_at",
    "updated_at"
  ],
  "properties": {
    "resource": {
      "description": "On a response that is this amendment alone; the entries of a contract's `amendments` carry none.",
      "type": "string",
      "example": "document_contract_amendment"
    },
    "document_id": {
      "description": "This document, the instrument.",
      "type": "string",
      "example": "7c3d1e2f4a5b6c7d8e9f0a1b"
    },
    "document_name": {
      "description": "This document's name.",
      "type": "string",
      "example": "Aditivo 1 - Contrato de prestação de serviços.pdf"
    },
    "parent_document_id": {
      "description": "The contract document whose terms change.",
      "type": "string",
      "example": "66b2f0e1c3a4d5e6f7a8b9c0"
    },
    "relation_type": {
      "type": "string",
      "enum": [
        "amendment",
        "renewal",
        "termination"
      ],
      "example": "amendment"
    },
    "number": {
      "description": "Position among the parent's applied amendments by signing date; `null` while pending.",
      "type": [
        "integer",
        "null"
      ],
      "example": 1
    },
    "status": {
      "description": "`applied` once the delta moved the parent's terms.",
      "type": "string",
      "enum": [
        "pending",
        "applied"
      ],
      "example": "pending"
    },
    "document_status": {
      "description": "This document's own status, so a declined, cancelled or expired instrument shows as such. An instrument applies only while its document is `certificated`: one whose document reads `failed` after it was signed waits, with no `apply_error`, until it is certificated again, and then applies in its place in the signing order.",
      "type": "string",
      "example": "pending_signature"
    },
    "apply_error": {
      "description": "Why a signed instrument has not applied yet, retried every hour: the workspace's plan does not include contract tracking (it applies on the first run after the plan returns), the parent would not take the delta, an instrument signed before this one has not applied yet, one signed after it has already applied (this one then stays blocked: unlink it, and record what it still changes on a new instrument), or an unexpected failure.",
      "type": [
        "string",
        "null"
      ]
    },
    "currency": {
      "description": "The currency of the amounts in `terms` and `changes`. Once applied, the contract's currency at that moment, kept whatever the contract moves to later. While pending (and for an instrument applied before this was kept), the one this instrument moves the contract to, otherwise the contract's. `null` when neither has one.",
      "type": [
        "string",
        "null"
      ],
      "example": "BRL"
    },
    "terms": {
      "description": "The delta: only the terms this instrument changes; `null` when it changes none (a termination on the day it is signed). Each comes back as it was sent, a number or a boolean sent as text too.",
      "properties": {
        "value": {
          "type": [
            "number",
            "string"
          ]
        },
        "currency": {
          "type": "string"
        },
        "start_date": {
          "type": "string",
          "format": "date"
        },
        "end_date": {
          "type": "string",
          "format": "date"
        },
        "auto_renew": {
          "type": [
            "boolean",
            "integer",
            "string"
          ]
        },
        "renewal_term_months": {
          "type": [
            "integer",
            "string"
          ]
        },
        "notice_period_days": {
          "type": [
            "integer",
            "string"
          ]
        },
        "counterparty_name": {
          "type": "string"
        },
        "counterparty_taxpayer_id": {
          "type": [
            "string",
            "integer"
          ]
        },
        "metadata": {
          "description": "As sent, a key to remove with `null`; `[]` when the link empties them.",
          "type": [
            "object",
            "array"
          ],
          "items": {},
          "maxItems": 0,
          "additionalProperties": {
            "type": [
              "string",
              "number",
              "boolean",
              "null"
            ]
          }
        }
      },
      "type": [
        "object",
        "null"
      ],
      "example": {
        "value": 130000,
        "end_date": "2028-06-30"
      }
    },
    "changes": {
      "description": "Every parent field the roll-up moves, as `{from, to}`: a preview while pending, the record once applied; `null` when it moves none.",
      "type": [
        "object",
        "null"
      ],
      "example": {
        "value": {
          "from": 120000.5,
          "to": 130000
        },
        "end_date": {
          "from": "2027-10-31",
          "to": "2028-06-30"
        },
        "term": {
          "from": 1,
          "to": 2
        }
      },
      "additionalProperties": {
        "description": "Keyed by the contract's own field.",
        "required": [
          "from",
          "to"
        ],
        "properties": {
          "from": {
            "type": [
              "string",
              "number",
              "boolean",
              "object",
              "null"
            ],
            "additionalProperties": true
          },
          "to": {
            "type": [
              "string",
              "number",
              "boolean",
              "object",
              "null"
            ],
            "additionalProperties": true
          }
        },
        "type": "object"
      }
    },
    "applied_at": {
      "type": [
        "string",
        "null"
      ],
      "format": "date-time"
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-23T12:00:00Z"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-23T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/DocumentContractInput`

```json
{
  "description": "Every attribute is optional and only the ones sent change. `null` clears an attribute, except `auto_renew` (back to `false`) and `currency` (back to `BRL` while a `value` is set); `status` does not accept `null`. An `end_date` moved later, or set where there was none, starts a new `term`.",
  "properties": {
    "status": {
      "description": "On creation any status, so a contract that ended before it was tracked is registered as it ended: `expired` needs an `end_date` in the past, `terminated` its `end_date`; neither is walked by the lifecycle. Afterwards only `draft` or `active` (a contract in force never goes back to `draft`): `expired` and `terminated` are set by the lifecycle and the terminate endpoint; an expired contract is reopened by renewing it or by moving its `end_date` to today or later; a terminated one stays terminated. Left out on creation: `active`.",
      "type": "string",
      "enum": [
        "draft",
        "active",
        "expired",
        "terminated"
      ]
    },
    "counterparty_name": {
      "description": "Emoji are kept.",
      "type": [
        "string",
        "null"
      ],
      "maxLength": 255
    },
    "counterparty_taxpayer_id": {
      "description": "A valid CPF or CNPJ, formatted or not.",
      "type": [
        "string",
        "null"
      ]
    },
    "value": {
      "description": "Two decimal places at most.",
      "type": [
        "number",
        "null"
      ],
      "maximum": 9999999999999.99,
      "minimum": 0
    },
    "currency": {
      "description": "Three letters, such as `BRL` or `USD`, stored in capitals; `BRL` when a `value` is set without one.",
      "type": [
        "string",
        "null"
      ],
      "example": "BRL"
    },
    "start_date": {
      "description": "`YYYY-MM-DD`, from the year 1000.",
      "type": [
        "string",
        "null"
      ],
      "format": "date"
    },
    "end_date": {
      "description": "`YYYY-MM-DD`, on or after `start_date`.",
      "type": [
        "string",
        "null"
      ],
      "format": "date"
    },
    "auto_renew": {
      "description": "Whether the hourly run starts the next term the day after `end_date`, by `renewal_term_months`, instead of expiring the contract.",
      "type": [
        "boolean",
        "null"
      ]
    },
    "renewal_term_months": {
      "description": "How far a renewal by the term moves `end_date`; 12 when unset.",
      "type": [
        "integer",
        "null"
      ],
      "maximum": 600,
      "minimum": 1
    },
    "notice_period_days": {
      "description": "Days before `end_date` the notice period starts (`document_contract_renewal_notice`); none when unset.",
      "type": [
        "integer",
        "null"
      ],
      "maximum": 3650,
      "minimum": 0
    },
    "owner_id": {
      "description": "An active member of this workspace.",
      "type": [
        "string",
        "null"
      ]
    },
    "metadata": {
      "description": "Your own fields: up to 50 keys of 1 to 40 letters, digits, `_`, `-` or `.`, each holding plain text of at most 500 characters; no number under a key ending in `_at`, or `stuck_since`.",
      "maxProperties": 50,
      "type": [
        "object",
        "null"
      ],
      "additionalProperties": {
        "type": "string",
        "maxLength": 500
      }
    },
    "external_references": {
      "description": "Replaces the whole list; `[]` or `null` clears it. Two items whose `system` and `id` compare equal case aside are one reference (the first sent is kept); a pair the database takes for one beyond that (accents, `ß` and `ss`) answers `400`.",
      "type": [
        "array",
        "null"
      ],
      "items": {
        "required": [
          "system",
          "id"
        ],
        "properties": {
          "system": {
            "description": "Letters, digits, `_`, `-` and `.`; stored in lower case.",
            "type": "string",
            "maxLength": 64,
            "example": "hubspot"
          },
          "id": {
            "description": "Kept as sent; must not contain emoji or other 4-byte characters.",
            "type": "string",
            "maxLength": 255,
            "example": "98765"
          }
        },
        "type": "object"
      },
      "maxItems": 20
    },
    "parent_document_id": {
      "description": "Links the document as an amendment of this contract document, or of any document in its family (resolved to the root); `null` unlinks a pending amendment. With it, the other attributes are the terms the instrument changes, not terms of its own; on a pending amendment a `null` value drops that term from the delta rather than clearing it on the parent.",
      "type": [
        "string",
        "null"
      ]
    },
    "relation_type": {
      "description": "Required on the first link. `amendment` may change `value`, `currency`, `start_date` (effective from, display only), `end_date`, `auto_renew`, `renewal_term_months`, `notice_period_days`, `counterparty_name`, `counterparty_taxpayer_id` and `metadata`; `renewal` only `end_date` and `value`; `termination` only `end_date` (the effective date).",
      "type": "string",
      "enum": [
        "amendment",
        "renewal",
        "termination"
      ]
    },
    "updated_at": {
      "description": "Optional precondition: the `updated_at` the client read the contract (or this document's amendment link) with, as the API returned it. If the contract or link changed since, nothing is written and the answer is `409` with `code: ContractChanged`. Not sent, or `null`: the write applies whatever changed meanwhile (last write wins). Compared to the second; a fraction of a second, as a JavaScript date prints it, is read and ignored. New terms and a first link have nothing to have read, so sending one answers `409`; on a pending amendment, send the link's own `updated_at` (the GET on that document).",
      "type": [
        "string",
        "null"
      ],
      "format": "date-time",
      "example": "2026-10-23T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/DocumentEnvelope`

```json
{
  "description": "Documents sent together to the same signers. Each document keeps its own assignment, status, certificate and downloads.",
  "required": [
    "id",
    "name",
    "message",
    "team_id",
    "documents",
    "counts",
    "created_at"
  ],
  "properties": {
    "resource": {
      "description": "Present in single-resource responses.",
      "type": "string",
      "example": "envelope"
    },
    "id": {
      "type": "string",
      "example": "1a2f3c4d5e6f708192a3b4c5d6e"
    },
    "name": {
      "type": "string",
      "example": "Contrato de prestação de serviços"
    },
    "team_id": {
      "description": "The team of its documents, which share one or none; `null` when everyone in the workspace sees them.",
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "message": {
      "type": [
        "string",
        "null"
      ],
      "example": "Segue o contrato e seus anexos."
    },
    "documents": {
      "description": "The envelope's documents, in the order it lists them.",
      "type": "array",
      "items": {
        "required": [
          "id",
          "position",
          "name",
          "status",
          "artifacts",
          "signers"
        ],
        "properties": {
          "id": {
            "type": "string",
            "example": "615601fab04c0a3147bb1246"
          },
          "position": {
            "description": "The document's place in the envelope's order, from 1.",
            "type": "integer",
            "minimum": 1,
            "example": 1
          },
          "name": {
            "type": "string",
            "example": "contrato.pdf"
          },
          "status": {
            "description": "Status code — see GET /v1/documents/statuses.",
            "type": "string",
            "example": "pending_signature"
          },
          "artifacts": {
            "description": "The document's files, as its own read (`GET /v1/documents/{documentId}`) gives them: always `original`, plus `thumbnail` once one exists, and for a certificated document `certificated`, `certificate-page`, `bundle` and, when signed with a digital certificate, `pades`. In the envelope list (`GET /v1/accounts/{accountId}/envelopes`) only `thumbnail`, given without checking that it exists: its URL answers `404` until the thumbnail is generated.",
            "type": "object",
            "example": {
              "original": "https://api.assinafy.com.br/v1/documents/615601fab04c0a3147bb1246/download/original",
              "thumbnail": "https://api.assinafy.com.br/v1/documents/615601fab04c0a3147bb1246/thumbnail"
            },
            "additionalProperties": {
              "type": "string"
            }
          },
          "signers": {
            "description": "The document's signers: a signer appears only on the documents they are on.",
            "type": "array",
            "items": {
              "required": [
                "id",
                "full_name",
                "email",
                "whatsapp_phone_number",
                "completed",
                "signed_at"
              ],
              "properties": {
                "id": {
                  "type": "string",
                  "example": "fa8c140cb49b79f940aab95fddd"
                },
                "full_name": {
                  "type": "string",
                  "example": "Ana Souza"
                },
                "email": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "example": "ana@example.com"
                },
                "whatsapp_phone_number": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "example": "+5548999990001"
                },
                "completed": {
                  "description": "Whether they have signed this document.",
                  "type": "boolean",
                  "example": false
                },
                "signed_at": {
                  "description": "When they signed this document; `null` until they do.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "date-time",
                  "example": "2026-11-06T14:30:00Z"
                }
              },
              "type": "object"
            }
          }
        },
        "type": "object"
      }
    },
    "counts": {
      "description": "How many of its documents are in each status (status code => count); only the statuses present. An envelope has no status of its own. `null` once it lists no document: every one deleted or taken out.",
      "type": [
        "object",
        "null"
      ],
      "example": {
        "certificated": 1,
        "pending_signature": 2
      },
      "additionalProperties": {
        "type": "integer"
      }
    },
    "signing_urls": {
      "description": "One entry per signer, as on an assignment (`SigningUrl`): the link of the document their invitation is sent from while it waits for them, else of their first document that still does (the e-mail page asks that document for the invitation again; any of their links opens the whole envelope). Left out for a read-only member.",
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/SigningUrl"
      }
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-11-04T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/DocumentPage`

```json
{
  "properties": {
    "id": {
      "type": "string",
      "example": "615601faf166d6d1d8e7dc30"
    },
    "number": {
      "type": "integer",
      "example": 1
    },
    "height": {
      "type": "integer",
      "example": 2100
    },
    "width": {
      "type": "integer",
      "example": 1275
    },
    "download_url": {
      "type": "string",
      "example": "https://api.assinafy.com.br/v1/documents/doc1/pages/1a/download"
    }
  },
  "type": "object"
}
```

### `schemas/EmbedOrigin`

```json
{
  "description": "An origin allowed to embed the workspace's signing pages.",
  "properties": {
    "id": {
      "description": "Embed origin ID.",
      "type": "string",
      "example": "6f1c2a9e0b"
    },
    "resource": {
      "description": "Only when one is created or updated.",
      "type": "string",
      "example": "account_embed_origin"
    },
    "origin": {
      "description": "Exact `scheme://host[:port]`.",
      "type": "string",
      "example": "https://app.example.com"
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-11-04T12:05:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/EmbedSession`

```json
{
  "description": "A single-use embed session for an embedded signer.",
  "properties": {
    "url": {
      "description": "Load this URL in an iframe within 5 minutes. Opening it spends the token.",
      "type": "string",
      "example": "https://app.assinafy.com.br/embed/3f2c9a1e5b7d4c68a0e1f2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7"
    },
    "expires_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-11-04T12:05:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/Envelope`

```json
{
  "description": "Standard success wrapper. Operations add their own `data`.",
  "properties": {
    "status": {
      "description": "HTTP status code, mirrored in the body.",
      "type": "integer",
      "example": 200
    },
    "message": {
      "description": "Human-readable message; empty on success.",
      "type": "string",
      "example": ""
    }
  },
  "type": "object"
}
```

### `schemas/EnvelopeCreateRequest`

```json
{
  "description": "An envelope as sent: on creation, and to estimate what creating it would cost.",
  "required": [
    "name",
    "signers",
    "documents"
  ],
  "properties": {
    "name": {
      "description": "What the invitation calls what is being signed, in place of a document's name. `<` is refused (`400`).",
      "type": "string",
      "maxLength": 255,
      "minLength": 1,
      "example": "Contrato de prestação de serviços"
    },
    "message": {
      "description": "Optional message sent to every signer; their invitation adds the names of the documents they are on.",
      "type": [
        "string",
        "null"
      ],
      "example": "Segue o contrato e seus anexos."
    },
    "max_total_credits": {
      "description": "Optional ceiling on what this request may spend (`null` or left out, none), as on an assignment: refused with `409` and code `CreditCeilingExceeded`, nothing created or charged, when the envelope's total credits are above it. A value that is not a number of credits, zero or more, answers `400`; numeric text counts, as a form-encoded body sends it. The estimate ignores it.",
      "type": [
        "number",
        "null"
      ],
      "minimum": 0,
      "example": 1.5
    },
    "allow_handoff": {
      "description": "Paid plans only. A verified Email or Whatsapp signer can transfer all remaining eligible documents in the envelope, each document once. One invitation is charged, by the original channel, at the price in effect then.",
      "type": [
        "boolean",
        "null"
      ],
      "default": false
    },
    "reminder": {
      "description": "Automatic e-mail reminders, as on an assignment, for the whole envelope: each signer gets one for all their documents of it still to sign, from their invitation, and stopping them stops the envelope's. A document added later takes the envelope's. Left out or `null`, none; anything else answers `400`, and any on the free plan `403` (`PlanRestricted`). The estimate checks it and prices nothing for it.",
      "type": [
        "string",
        "null"
      ],
      "enum": [
        "daily",
        "weekly",
        null
      ],
      "example": "weekly"
    },
    "require_signature_image": {
      "description": "`true`: a signer signs only once they have a signature image, as in **Create assignment**, for every document of the envelope; one added later takes the envelope's. A `DigitalCertificate` signer needs none. `false`, `null` or left out, signing as before; anything else answers `400`.",
      "type": [
        "boolean",
        "null"
      ],
      "example": false
    },
    "hide_signers": {
      "description": "Paid plans only (`403`, `PlanRestricted`). `true`: the signers are hidden from each other, as in **Create assignment**, on every document of the envelope; one added later takes the envelope's. Not with a `DigitalCertificate` signer (`400`). `false`, `null` or left out, as before; anything else answers `400`.",
      "type": [
        "boolean",
        "null"
      ],
      "example": false
    },
    "hide_signer_count": {
      "description": "Only with `hide_signers: true` (`400` otherwise): the signers are not told how many they are, as in **Create assignment**; a document added later takes the envelope's.",
      "type": [
        "boolean",
        "null"
      ],
      "example": false
    },
    "signers": {
      "description": "Every signer of the envelope, once, by id: up to 20. They all sign at once: an envelope takes no `step`.",
      "type": "array",
      "items": {
        "required": [
          "id"
        ],
        "properties": {
          "id": {
            "description": "An existing signer's ID.",
            "type": "string",
            "minLength": 1,
            "example": "fa8c140cb49b79f940aab95fddd"
          },
          "verification_method": {
            "description": "As on an assignment. A `DigitalCertificate` signer signs only virtual documents, alone on each, each with their certificate, and is charged on each. An `IdDocumentFaceMatchBasic` signer checks their identity once for the whole envelope, and is charged for it once.",
            "type": "string",
            "enum": [
              "Email",
              "Whatsapp",
              "DigitalCertificate",
              "IdDocumentFaceMatchBasic"
            ],
            "example": "Email"
          },
          "notification_methods": {
            "description": "As on an assignment: one method, inferred from `verification_method` when left out.",
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "Email",
                "Whatsapp"
              ]
            },
            "maxItems": 1,
            "example": [
              "Email"
            ]
          },
          "embedded": {
            "description": "As on an assignment: the signer signs inside your app, through an embed session, on every document of the envelope, the ones added later too. Their `signing_urls` entry has no link (`url` is `null`). An embed session minted on any of their documents still waiting for them lists the documents of the envelope they still have to sign, and the code their invitation carries verifies them there.",
            "type": "boolean",
            "default": false
          },
          "sign_as": {
            "description": "As on an assignment: the capacity the signer signs in, here on every document of the envelope they are on, the ones added later too. `Sign`, plain signing, when left out or `null`; any other value prints on their row of each document's certificate page and is read back per document with **Get signer capacities**. Matched exactly; anything else answers `400` naming `signers[i].sign_as`. The estimate checks it and prices nothing for it.",
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "Sign",
              "Approve",
              "Acknowledge",
              "Party",
              "Witness",
              "Intervening",
              "Receipt",
              "IssuerEndorserGuarantor",
              "IssuerEndorserGuarantorSurety",
              "Surety",
              "PartySurety",
              "JointDebtor",
              "PartyJointDebtor",
              "ContractingParty",
              "ContractedParty",
              "Landlord",
              "Tenant",
              "Buyer",
              "Seller",
              "AttorneyInFact",
              "LegalRepresentative",
              "Employer",
              "Employee",
              null
            ],
            "example": "Witness"
          }
        },
        "type": "object"
      },
      "maxItems": 20,
      "minItems": 1
    },
    "documents": {
      "description": "The documents, in the order the envelope lists them: up to 20.",
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/EnvelopeDocumentRequest"
      },
      "maxItems": 20,
      "minItems": 1
    }
  },
  "type": "object"
}
```

### `schemas/EnvelopeDocumentRequest`

```json
{
  "description": "A document of an envelope, as sent on creation (`documents[]`) and when added.",
  "required": [
    "id",
    "signer_ids"
  ],
  "properties": {
    "id": {
      "description": "A `metadata_ready` document of the workspace with no assignment, filed under the same team as the envelope's other documents, or under none as they are (`400` otherwise).",
      "type": "string",
      "minLength": 1,
      "example": "615601fab04c0a3147bb1246"
    },
    "method": {
      "description": "As on an assignment: `virtual` (the default), signed on its virtual page, or `collect`, signed on the fields placed in `entries`.",
      "type": "string",
      "default": "virtual",
      "enum": [
        "virtual",
        "collect"
      ]
    },
    "entries": {
      "description": "Required for `collect`, as on an assignment: the fields placed on each page of the document. Its signers are the ones on its fields, exactly its `signer_ids`.",
      "type": "array",
      "items": {
        "required": [
          "page_id",
          "fields"
        ],
        "properties": {
          "page_id": {
            "description": "A page of the document.",
            "type": "string"
          },
          "fields": {
            "description": "The fields placed on this page. A page with none adds nothing, as on an assignment.",
            "type": "array",
            "items": {
              "required": [
                "signer_id",
                "field_id",
                "display_settings"
              ],
              "properties": {
                "signer_id": {
                  "description": "A signer of the document.",
                  "type": "string"
                },
                "field_id": {
                  "description": "A field definition of the workspace.",
                  "type": "string"
                },
                "display_settings": {
                  "$ref": "#/components/schemas/DisplaySettings"
                },
                "field_name": {
                  "description": "The field's name on this document, shown to the signer in place of its definition's, which stays as it is. Its definition's when left out, `null` or blank. Not text, longer than 255 characters (an emoji counts as about 13) or with HTML, `400`. Not used for a `signature`, `initial` or `signatureDate` field.",
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 255,
                  "example": "Cargo na empresa"
                },
                "field_required": {
                  "description": "Whether this document needs the field's value, in place of its definition's `is_required`, which stays as it is: `false`, the signer may leave it empty; `true`, they must fill it. Its definition's when left out or `null`; anything else, `400`. Not used for a `signature`, `initial` or `signatureDate` field, always required.",
                  "type": [
                    "boolean",
                    "null"
                  ],
                  "example": false
                }
              },
              "type": "object"
            }
          }
        },
        "type": "object"
      },
      "minItems": 1
    },
    "signer_ids": {
      "description": "The signers of this document, each listed once: on creation, signers listed in `signers`; when added, signers of the envelope's documents.",
      "type": "array",
      "items": {
        "type": "string"
      },
      "minItems": 1,
      "example": [
        "fa8c140cb49b79f940aab95fddd"
      ]
    },
    "expires_at": {
      "description": "This document's expiration, read as on an assignment, at least one hour in the future. Text is read as a date: ISO 8601 is the format to send (a UTC offset in the value is honored, a value without one is read as UTC, and a date alone means 23:59 UTC that day), and text that is a number is Unix time. A number is Unix time in seconds, its fraction dropped. Null, 0, an empty text or leaving it out means no expiration; a value that can't be read as a date answers `400`.",
      "example": "2026-12-31T23:59:59Z",
      "oneOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "null"
        }
      ]
    },
    "copy_receiver_ids": {
      "description": "Signer IDs that only receive a copy of this document, as on an assignment.",
      "type": "array",
      "items": {
        "type": "string"
      },
      "example": [
        "cr8c140cb49b79f940aab95fddd"
      ]
    }
  },
  "type": "object"
}
```

### `schemas/ErrorEnvelope`

```json
{
  "description": "Standard error wrapper. `status` mirrors the HTTP status code.",
  "properties": {
    "status": {
      "type": "integer",
      "example": 400
    },
    "message": {
      "description": "Human-readable error message.",
      "type": "string",
      "example": "Bad request."
    },
    "data": {
      "description": "Always `null`.",
      "maxProperties": 0,
      "type": [
        "object",
        "null"
      ],
      "example": null
    },
    "code": {
      "description": "On the refusals a client can act on: see Reading a refusal, and the route's own description.",
      "type": "string",
      "example": "PlanRestricted",
      "x-only_where_declared": true
    },
    "errors": {
      "description": "On a `400` about a field (a model's validation, a missing or an unknown field): one entry per field in error, or one with `field` `null` about the request as a whole; `message` stays the first entry's. See Reading a refusal.",
      "type": "array",
      "items": {
        "required": [
          "field",
          "code",
          "message"
        ],
        "properties": {
          "field": {
            "description": "The field as sent, a dot for a nested one (`address.line1`) and brackets for an item of a list (`user_ids[0]`); `null` when the request as a whole is refused.",
            "type": [
              "string",
              "null"
            ],
            "example": "full_name"
          },
          "code": {
            "description": "`Required`, `UnknownField` or `Invalid`; the contract endpoints have codes of their own.",
            "type": "string",
            "example": "Required"
          },
          "message": {
            "description": "In the platform's language.",
            "type": "string",
            "example": "Full Name cannot be blank."
          }
        },
        "type": "object"
      },
      "x-only_where_declared": true
    }
  },
  "type": "object"
}
```

### `schemas/Field`

```json
{
  "description": "A reusable field definition.",
  "properties": {
    "resource": {
      "description": "Always `field_definition` in single-resource responses; list items carry none.",
      "type": "string",
      "example": "field_definition"
    },
    "id": {
      "type": "string",
      "example": "6152120297080d55bdd13197"
    },
    "name": {
      "type": "string",
      "example": "Signature"
    },
    "type": {
      "description": "One of the types `GET /v1/field-types` lists, or a built-in one. A `checkbox` takes `true` (ticked) or `false`; a `choice` takes one of its `choices`, exactly. A required `checkbox` must be `true`.",
      "type": "string",
      "example": "signature"
    },
    "choices": {
      "description": "A pick-one field's options (type `choice`): 2 to 20 different plain texts of up to 100 characters: no line break or other control character, `<`, `>` or HTML entity (`&amp;`), no space at either end, and only characters Windows-1252 has (the certificate prints them in it). Only a `choice` definition has them. On an assignment's item, the choices offered when the assignment was created: editing the definition changes them for later assignments only.",
      "type": "array",
      "items": {
        "type": "string"
      },
      "example": [
        "Mensal",
        "Anual"
      ]
    },
    "display": {
      "description": "How a pick-one (type `choice`) is shown on the signing page: `menu`, a dropdown, or `radio`, one button per choice. Only a `choice` definition has it; on an assignment's item it is the definition's as it is now. The certificate prints the chosen text either way.",
      "type": "string",
      "enum": [
        "menu",
        "radio"
      ],
      "example": "menu"
    },
    "regex": {
      "type": [
        "string",
        "null"
      ]
    },
    "is_pre_defined": {
      "type": "boolean"
    },
    "is_active": {
      "description": "Whether the field is offered for new placements: the field list leaves an inactive one out unless `include_inactive` is set. Documents and templates already using an inactive field keep working: its values are still validated and signed.",
      "type": "boolean"
    },
    "is_required": {
      "type": "boolean"
    },
    "is_standard": {
      "type": "boolean"
    },
    "is_read_only": {
      "type": "boolean"
    },
    "is_visible": {
      "type": "boolean"
    }
  },
  "type": "object"
}
```

### `schemas/FieldValue`

```json
{
  "description": "What a signer gives a field.",
  "oneOf": [
    {
      "type": [
        "string",
        "number",
        "boolean"
      ]
    },
    {
      "type": "object",
      "additionalProperties": {
        "$ref": "#/components/schemas/FieldValue"
      }
    },
    {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/FieldValue"
      }
    },
    {
      "type": "null"
    }
  ]
}
```

### `schemas/NotificationHistoryEntry`

```json
{
  "description": "A single notification delivery record for a signer channel.",
  "properties": {
    "event": {
      "type": "string",
      "example": "signature_request"
    },
    "status": {
      "description": "Furthest delivery stage reached. `opened` means the email was opened/clicked or the WhatsApp message was read.",
      "type": "string",
      "enum": [
        "sent",
        "delivered",
        "opened",
        "failed"
      ],
      "example": "failed"
    },
    "error_code": {
      "description": "Why the notification failed. Only set when `status` is `failed`.",
      "type": [
        "string",
        "null"
      ],
      "enum": [
        "MailboxFull",
        "AddressNotFound",
        "AddressSuppressed",
        "ContentRejected",
        "MarkedAsSpam",
        "NotOnWhatsapp",
        "RecipientRestricted",
        "NotSent",
        "Unknown",
        null
      ],
      "example": "MailboxFull"
    },
    "error_message": {
      "description": "Human-readable, localized explanation of `error_code`. Only set when `status` is `failed`.",
      "type": [
        "string",
        "null"
      ],
      "example": "A caixa de entrada do destinatário está cheia. Peça ao signatário para liberar espaço ou use outro e-mail."
    },
    "sent_at": {
      "type": [
        "string",
        "null"
      ],
      "format": "date-time",
      "example": "2026-07-07T12:00:00Z"
    },
    "failed_at": {
      "type": [
        "string",
        "null"
      ],
      "format": "date-time",
      "example": "2026-07-07T12:05:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/OAuthRevokeRequest`

```json
{
  "description": "Body of `POST /v1/oauth/revoke`. Sent form-encoded per RFC 7009, or as JSON.",
  "required": [
    "token",
    "client_id"
  ],
  "properties": {
    "token": {
      "type": "string"
    },
    "token_type_hint": {
      "type": "string",
      "enum": [
        "access_token",
        "refresh_token"
      ]
    },
    "client_id": {
      "type": "string"
    },
    "client_secret": {
      "type": "string"
    }
  },
  "type": "object"
}
```

### `schemas/OAuthTokenRequest`

```json
{
  "description": "Body of `POST /v1/oauth/token`. Sent form-encoded per RFC 6749, or as JSON.",
  "required": [
    "grant_type",
    "client_id"
  ],
  "properties": {
    "grant_type": {
      "description": "`urn:ietf:params:oauth:grant-type:token-exchange` is for internal service clients only (Assinafy's own MCP server) — an ordinary confidential or public client authenticates with it and always gets `invalid_client`, exactly as an unrecognized client would. Everyday integrators use `authorization_code` and `refresh_token`.",
      "type": "string",
      "enum": [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:token-exchange"
      ]
    },
    "code": {
      "description": "Required for `authorization_code`.",
      "type": "string"
    },
    "redirect_uri": {
      "description": "Required for `authorization_code`.",
      "type": "string",
      "format": "uri"
    },
    "code_verifier": {
      "description": "Required for `authorization_code`. RFC 7636: 43-128 characters from [A-Za-z0-9-._~]. Shorter values are rejected with `invalid_grant`.",
      "type": "string"
    },
    "refresh_token": {
      "description": "Required for `refresh_token`.",
      "type": "string"
    },
    "client_id": {
      "type": "string"
    },
    "client_secret": {
      "description": "Confidential clients only. Public clients authenticate with PKCE and are never issued a secret; the token-exchange grant requires a confidential, internal-service client and therefore always requires this.",
      "type": "string"
    },
    "resource": {
      "description": "RFC 8707 resource indicator. For `authorization_code`/`refresh_token`, optional; when present it must be the `resource` value published by /.well-known/oauth-protected-resource and must match the one sent to /authorize, otherwise `invalid_target`. For the token-exchange grant it is REQUIRED and must equal this API's own resource identifier exactly (never a front-end resource such as the MCP server), otherwise `invalid_target`.",
      "type": "string",
      "format": "uri"
    },
    "subject_token": {
      "description": "Token-exchange grant only. Required. The front-end resource's access token being traded in. Must be a live, original (never itself exchanged) token minted for a resource this server issues tokens for, other than this API's own audience.",
      "type": "string"
    },
    "subject_token_type": {
      "description": "Token-exchange grant only. Required; only `urn:ietf:params:oauth:token-type:access_token` is supported.",
      "type": "string",
      "enum": [
        "urn:ietf:params:oauth:token-type:access_token"
      ]
    },
    "requested_token_type": {
      "description": "Token-exchange grant only. Optional; when present it must agree with the only type this server issues.",
      "type": "string",
      "enum": [
        "urn:ietf:params:oauth:token-type:access_token"
      ]
    }
  },
  "type": "object"
}
```

### `schemas/ResendCostEstimate`

```json
{
  "description": "Credits a reminder to one signer will take, and whether the account can pay for it. A reminder uses no document.",
  "properties": {
    "total": {
      "description": "Sum of the `breakdown` costs.",
      "type": "number",
      "example": 0.45
    },
    "breakdown": {
      "type": "array",
      "items": {
        "properties": {
          "code": {
            "type": "string",
            "example": "NotificationWhatsappResend"
          },
          "name": {
            "type": "string",
            "example": "Whatsapp Notification Resend"
          },
          "cost": {
            "type": "number",
            "example": 0.45
          }
        },
        "type": "object"
      }
    },
    "credit_balance": {
      "description": "Credits available. `null` when the account's credits are not limited.",
      "type": [
        "number",
        "null"
      ],
      "example": 10
    },
    "has_sufficient_credits": {
      "description": "Whether the reminder would pass its credit check now: the check the reminder itself makes, so a contract that allows overage passes with a low `credit_balance`, and a plan whose payment is pending doesn't, whatever the balance.",
      "type": "boolean",
      "example": true
    }
  },
  "type": "object"
}
```

### `schemas/SendConflict`

```json
{
  "description": "What the error of a send refused with `409` adds, when it takes `max_total_credits` and an `Idempotency-Key`.",
  "properties": {
    "status": {
      "type": "integer",
      "example": 409
    },
    "code": {
      "type": "string",
      "enum": [
        "CreditCeilingExceeded",
        "IdempotencyKeyInUse"
      ]
    },
    "total_credits": {
      "description": "With `CreditCeilingExceeded`: what the send costs now.",
      "type": "number",
      "example": 1.5
    },
    "max_total_credits": {
      "description": "With `CreditCeilingExceeded`: the ceiling it was sent with.",
      "type": "number",
      "example": 1
    }
  },
  "type": "object"
}
```

### `schemas/Signer`

```json
{
  "description": "A signing party belonging to a workspace account.",
  "properties": {
    "resource": {
      "description": "Present in single-resource responses.",
      "type": "string",
      "example": "signer"
    },
    "id": {
      "type": "string",
      "example": "62d6ee35c7741ca4006b9e11"
    },
    "full_name": {
      "type": "string",
      "example": "John Signer"
    },
    "email": {
      "type": [
        "string",
        "null"
      ],
      "format": "email",
      "example": "ana@example.invalid"
    },
    "whatsapp_phone_number": {
      "description": "E.164 format; normalized on save. A number written with `+` is read with the country code it names first, and as Brazilian if it isn't valid there; one without `+` is read as a Brazilian area code and number first.",
      "type": [
        "string",
        "null"
      ],
      "example": "+5548999990000"
    },
    "government_id": {
      "description": "Signer's normalized CPF (11 digits) or CNPJ (14 characters; may be alphanumeric).",
      "type": [
        "string",
        "null"
      ],
      "example": "39053344705"
    },
    "has_accepted_terms": {
      "type": "boolean",
      "example": false
    },
    "language": {
      "description": "The language the signer chose on the signing page, kept for their later signature requests in the workspace and for the e-mails sent to them. `null` until they choose one: their e-mails are then in Brazilian Portuguese.",
      "type": [
        "string",
        "null"
      ],
      "enum": [
        "pt-BR",
        "en",
        null
      ],
      "example": null
    }
  },
  "type": "object"
}
```

### `schemas/SigningUrl`

```json
{
  "description": "One entry per signer whose turn has come. The link depends on how the signer gets the invitation: with `Email` it is a page that does not open the document by itself, where the signer asks for their invitation again by e-mail; with `Whatsapp` only it is `null` (the signer has their link in the WhatsApp message). An embedded signer (`embedded: true`) never gets a link: `url` is `null` and the integrator mints an embed session for them instead.",
  "properties": {
    "signer_id": {
      "type": "string"
    },
    "url": {
      "description": "See the schema description. `null` for a signer notified only by WhatsApp and for an embedded signer.",
      "type": [
        "string",
        "null"
      ],
      "example": "https://app.assinafy.com.br/sign/doc1?email=joe%40example.com"
    },
    "embedded": {
      "description": "Whether the signer was marked `embedded` when the assignment was created.",
      "type": "boolean",
      "example": false
    }
  },
  "type": "object"
}
```

### `schemas/StoredDisplaySettings`

```json
{
  "description": "Where the field sits on the page, as it was sent: a DisplaySettings object, whose numbers come back as text when they were sent as text. Empty (`[]`, an empty text or `null`) for an item with no place on a page, as in a `virtual` assignment.",
  "properties": {
    "left": {
      "type": [
        "number",
        "string"
      ],
      "example": 69
    },
    "top": {
      "type": [
        "number",
        "string"
      ],
      "example": 282
    },
    "width": {
      "type": [
        "number",
        "string"
      ],
      "example": 421
    },
    "height": {
      "type": [
        "number",
        "string"
      ],
      "example": 45.86
    },
    "fontFamily": {
      "type": "string",
      "example": "Arial"
    },
    "fontSize": {
      "type": [
        "number",
        "string"
      ],
      "example": 22
    },
    "backgroundColor": {
      "type": "string",
      "example": "#D5EBFF"
    }
  },
  "type": [
    "object",
    "array",
    "string",
    "null"
  ],
  "items": {},
  "maxItems": 0
}
```

### `schemas/Template`

```json
{
  "description": "A reusable document template.",
  "properties": {
    "resource": {
      "type": "string",
      "example": "template"
    },
    "id": {
      "type": "string",
      "example": "fa88b732db84d01427d4cdd1092"
    },
    "team_id": {
      "description": "The team the template is filed under, all of whose members see it whatever the team's visibility (a `sender` team limits only its documents and envelopes), and under which the documents sent from it go; `null` when everyone in the workspace sees it.",
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "name": {
      "type": "string",
      "example": "template.pdf"
    },
    "document_name": {
      "description": "The uploaded file's name. It does not name the documents created from the template: they take the `name` sent to Create from template, or the template's `name`.",
      "type": [
        "string",
        "null"
      ]
    },
    "message": {
      "description": "Default invitation message.",
      "type": [
        "string",
        "null"
      ]
    },
    "status": {
      "description": "As the list's `status` filter takes it: `Uploading` and `Uploaded` while the file is stored, `Processing` while its pages are read, then `Ready`, or `Failed`.",
      "type": "string",
      "enum": [
        "New",
        "Uploading",
        "Uploaded",
        "Processing",
        "Ready",
        "Failed"
      ],
      "example": "Ready"
    },
    "pages": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/TemplatePage"
      }
    },
    "roles": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/TemplateRole"
      }
    },
    "tags": {
      "type": "array",
      "items": {
        "properties": {
          "id": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "color": {
            "description": "6-char hex without leading #.",
            "type": [
              "string",
              "null"
            ],
            "example": "ff8800"
          }
        },
        "type": "object"
      }
    },
    "default_document_tags": {
      "description": "Applied to documents created from this template. Always on **Get template**; the other routes return them only with `expand=default_document_tags`.",
      "type": "array",
      "items": {
        "properties": {
          "id": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "color": {
            "description": "6-char hex without leading #.",
            "type": [
              "string",
              "null"
            ],
            "example": "ff8800"
          }
        },
        "type": "object"
      }
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-05-14T12:00:00Z"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-05-14T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/TemplateFieldPlacement`

```json
{
  "properties": {
    "id": {
      "type": "string"
    },
    "field_id": {
      "type": "string"
    },
    "role_id": {
      "type": "string"
    },
    "label": {
      "type": "string"
    },
    "display_settings": {
      "$ref": "#/components/schemas/StoredDisplaySettings"
    },
    "created_at": {
      "type": "string",
      "format": "date-time"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time"
    }
  },
  "type": "object"
}
```

### `schemas/TemplatePage`

```json
{
  "properties": {
    "id": {
      "type": "string"
    },
    "number": {
      "type": "integer",
      "example": 1
    },
    "height": {
      "type": "integer",
      "example": 2100
    },
    "width": {
      "type": "integer",
      "example": 1275
    },
    "download_url": {
      "type": "string"
    },
    "fields": {
      "type": "array",
      "items": {
        "$ref": "#/components/schemas/TemplateFieldPlacement"
      }
    }
  },
  "type": "object"
}
```

### `schemas/TemplateRole`

```json
{
  "properties": {
    "id": {
      "type": "string"
    },
    "resource": {
      "description": "Only when a role is created or updated.",
      "type": "string",
      "example": "template_role"
    },
    "name": {
      "description": "The `Editor` role is named `TemplateEditor`.",
      "type": "string",
      "example": "TemplateEditor"
    },
    "assignment_type": {
      "type": "string",
      "enum": [
        "Editor",
        "Signer",
        "CopyReceiver"
      ],
      "example": "Editor"
    },
    "created_at": {
      "type": "string",
      "format": "date-time"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time"
    }
  },
  "type": "object"
}
```

### `schemas/WebhookEndpoint`

```json
{
  "description": "A URL that receives the account's webhook events. Every active endpoint subscribed to an event receives it.",
  "properties": {
    "resource": {
      "description": "Always `activity_event_subscription` in single-resource responses.",
      "type": "string",
      "example": "activity_event_subscription"
    },
    "id": {
      "description": "Endpoint ID.",
      "type": "string",
      "example": "65f1c2a9b3e4d5f60718293a4b5c6d7e"
    },
    "name": {
      "description": "Label to tell endpoints apart.",
      "type": [
        "string",
        "null"
      ],
      "example": "ERP"
    },
    "url": {
      "description": "URL that receives the events; `https` is required for a new or changed URL. `null` on an endpoint switched off before it was ever set up.",
      "type": [
        "string",
        "null"
      ],
      "format": "uri",
      "example": "https://example.com/webhooks/assinafy"
    },
    "email": {
      "description": "Contact email for delivery-failure notices; `null` as `url`.",
      "type": [
        "string",
        "null"
      ],
      "format": "email",
      "example": "ops@example.com"
    },
    "events": {
      "description": "Event types delivered to this endpoint (see **List webhook event types**).",
      "type": "array",
      "items": {
        "type": "string"
      },
      "example": [
        "document_ready",
        "signer_signed_document"
      ]
    },
    "is_active": {
      "description": "Whether events are delivered to this endpoint.",
      "type": "boolean",
      "example": true
    },
    "is_held": {
      "description": "Whether deliveries are paused after 10 failures in a row: we probe the endpoint on a growing schedule and, while it is active, deliver what it missed when it answers (see **Delivery contract**). Sending `url` for an active endpoint, or `is_active: true`, lifts the pause and queues the events it missed oldest first.",
      "type": "boolean",
      "example": false
    },
    "held_since": {
      "description": "When the pause began (Unix timestamp, seconds); `null` while deliveries run.",
      "type": [
        "integer",
        "null"
      ],
      "example": null
    },
    "signing_enabled": {
      "description": "Whether deliveries carry a `webhook-signature` header (see **Webhook Payloads → Verifying signatures**).",
      "type": "boolean",
      "example": true
    },
    "created_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-01T12:00:00Z"
    },
    "updated_at": {
      "type": "string",
      "format": "date-time",
      "example": "2026-10-01T12:00:00Z"
    }
  },
  "type": "object"
}
```

### `schemas/WebhookEvent`

```json
{
  "description": "Body of every webhook delivery. Timestamps in the body (`created_at`, and the `*_at` fields of `subject`/`object`) are Unix timestamps in seconds, not the ISO strings the REST responses use. `subject` and `object` are serialized from their current state when the delivery is sent.",
  "required": [
    "id",
    "event",
    "created_at",
    "subject",
    "object",
    "account_id"
  ],
  "properties": {
    "id": {
      "description": "ID of the activity that produced the event.",
      "type": "integer",
      "example": 184467
    },
    "event": {
      "description": "Event type. See **List webhook event types**; `webhook_test` is sent only by **Send a test delivery**.",
      "type": "string",
      "example": "signer_viewed_document"
    },
    "message": {
      "description": "Reserved; currently always `null`.",
      "type": [
        "string",
        "null"
      ],
      "example": null
    },
    "payload": {
      "description": "Event-specific parameters. Events without parameters can carry `[]` or `null`.",
      "type": [
        "object",
        "array",
        "null"
      ],
      "items": {},
      "maxItems": 0,
      "additionalProperties": true
    },
    "origin": {
      "description": "Where the action came from, when it was triggered by a request.",
      "properties": {
        "ip": {
          "type": "string",
          "example": "203.0.113.7"
        },
        "user-agent": {
          "type": "string",
          "example": "Mozilla/5.0"
        }
      },
      "type": [
        "object",
        "null"
      ]
    },
    "created_at": {
      "description": "When the event was recorded (Unix timestamp, seconds).",
      "type": "integer",
      "example": 1790000000
    },
    "subject": {
      "description": "Who performed the action: a `User`, `Signer` or `Account` (the endpoint itself in a `webhook_test`; the document itself for `document_expiring`, `document_expired`, `signature_reminder_sent` and an automatic reminder's `signature_requested`), plus a `type` property naming it. An `Account` comes without its members.",
      "type": "object",
      "additionalProperties": true
    },
    "object": {
      "description": "What the action was performed on: a `Document`, `Signer` or `Template` with its relations expanded (the endpoint itself in a `webhook_test`), plus a `type` property naming it.",
      "type": "object",
      "additionalProperties": true
    },
    "account_id": {
      "description": "ID of the account that owns the event.",
      "type": "string",
      "example": "65f1c2a9b3e4d5f6"
    }
  },
  "type": "object"
}
```

## Webhook deliveries

Assinafy `POST`s every subscribed event to the endpoint URL, `<functions URL>/assinafy/webhook?token=<token>`, with the `schemas/WebhookEvent` body. Signature, delivery and expiration subscriptions are `signer_signed_document`, `signer_rejected_document`, `signer_replaced`, `user_rejected_document`, `document_ready`, `document_processing_failed`, `document_expired`, `signature_requested`, `signature_request_delivery_failed`, `signature_request_delivered`, `signature_request_opened`, `signer_identity_verified`, `signer_identity_verification_failed`, `signer_identity_review_required`, `signer_identity_review_approved` and `signer_identity_review_rejected`. Contract subscriptions are `document_contract_updated`, `document_contract_renewal_notice`, `document_contract_expiring`, `document_contract_expired`, `document_contract_renewed`, `document_contract_terminated`, `document_contract_amended` and `document_contract_amendment_updated`. Each has a `Document` as `object`. The `signature_requested` subscription covers both invitations and automatic reminders. A reminder also emits `signature_reminder_sent`, so only the first event is needed to refresh delivery history. `signer_replaced` means the sender put another person in a pending signer's place in Assinafy; the read replaces the stored signer list.

Signed endpoints add the Standard Webhooks headers below; the app verifies them with `WebhookVerifier.verifySignature(rawBody, headers)` (HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{rawBody}`, five-minute replay window). After authentication, the app reads only `account_id`, `event`, `object.type` and `object.id`. It finds the matching Twenty document in the endpoint's account and re-reads `contracts.get` for a contract event, or `documents.details` for a signature event. Contract events also refresh certificated and other final signature records. Payload terms, signer information and other body fields are never used or stored; duplicate deliveries only repeat the read. Existing endpoints on the app's own route acquire these subscriptions during reconciliation.

Headers:

```json
[
  {
    "name": "User-Agent",
    "in": "header",
    "required": true,
    "description": "Always `Assinafy-Webhooks/1.0`.",
    "schema": {
      "type": "string"
    },
    "example": "Assinafy-Webhooks/1.0"
  },
  {
    "name": "webhook-id",
    "in": "header",
    "required": true,
    "description": "Message ID: the same on every attempt of this event to this endpoint. Use it to deduplicate retries.",
    "schema": {
      "type": "string"
    },
    "example": "9f86d081884c7d659a2feaa0c55ad015"
  },
  {
    "name": "webhook-timestamp",
    "in": "header",
    "required": true,
    "description": "Unix timestamp (seconds) of this attempt.",
    "schema": {
      "type": "string"
    },
    "example": "1790000000"
  },
  {
    "name": "webhook-signature",
    "in": "header",
    "required": false,
    "description": "Sent only when signing is enabled on the endpoint: `v1,<base64 HMAC-SHA256>`; for 24 hours after a rotation with `keep_previous`, one such entry per secret, space-separated. See **Verifying signatures**.",
    "schema": {
      "type": "string"
    },
    "example": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE="
  }
]
```

Example body:

```json
{
  "id": 184413,
  "event": "document_ready",
  "message": null,
  "payload": null,
  "origin": null,
  "created_at": 1790003960,
  "subject": {
    "id": "65f1c2a9b3e4d5f6",
    "name": "ACME Contabilidade",
    "primary_color": "1d4ed8",
    "secondary_color": null,
    "notification_sender_type": "User",
    "created_at": 1772720000,
    "type": "Account"
  },
  "object": {
    "id": "66b2f0e1c3a4d5e6f7a8b9c0",
    "account_id": "65f1c2a9b3e4d5f6",
    "template_id": null,
    "team_id": null,
    "name": "Contrato de Prestação de Serviços.pdf",
    "status": "certificated",
    "artifacts": {
      "original": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/download/original",
      "thumbnail": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/thumbnail",
      "certificated": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/download/certificated",
      "certificate-page": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/download/certificate-page",
      "bundle": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/download/bundle"
    },
    "is_closed": true,
    "signing_url": "https://app.assinafy.com.br/sign/66b2f0e1c3a4d5e6f7a8b9c0",
    "verification_code": "a3f1c9e07b2d4e8f9a6c5b1d0e7f3a2c9b8d4e6f",
    "verification_url": "https://www.assinafy.com.br/verificador/a3f1c9e07b2d4e8f9a6c5b1d0e7f3a2c9b8d4e6f",
    "decline_reason": null,
    "declined_by": null,
    "tags": [],
    "created_at": 1790000000,
    "updated_at": 1790003960,
    "assignment": {
      "id": "66b2f2b3c4d5e6f7a8b9c0d1",
      "document_id": "66b2f0e1c3a4d5e6f7a8b9c0",
      "created_at": 1790003960,
      "sender_email": "signer10@example.invalid",
      "method": "virtual",
      "expires_at": 1792592000,
      "message": "Olá João, segue o contrato para assinatura.",
      "signers": [
        {
          "id": "66b2f0c9a1b2c3d4e5f6a7b8",
          "full_name": "João da Silva",
          "email": "signer11@example.invalid",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": null,
          "has_accepted_terms": true,
          "completed": true,
          "notification_history": [],
          "verification_method": "Email",
          "notification_methods": [
            "Email"
          ],
          "step": 1,
          "notified": true
        }
      ],
      "copy_receivers": [],
      "items": [
        {
          "id": "66b2f2b3c4d5e6f7a8b9c0d2",
          "page": null,
          "signer": {
            "id": "66b2f0c9a1b2c3d4e5f6a7b8",
            "full_name": "João da Silva",
            "email": "signer11@example.invalid",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": null,
            "has_accepted_terms": true
          },
          "field": {
            "id": "65f1c2aa0b1c2d3e4f5a6b7c",
            "name": "Virtual",
            "type": "virtual",
            "regex": null,
            "is_pre_defined": false,
            "is_active": true,
            "is_required": false,
            "is_standard": false,
            "is_read_only": false,
            "is_visible": false
          },
          "display_settings": [],
          "value": null,
          "completed": true
        }
      ],
      "summary": {
        "signer_count": 1,
        "completed_count": 1,
        "signers": [
          {
            "id": "66b2f0c9a1b2c3d4e5f6a7b8",
            "full_name": "João da Silva",
            "email": "signer11@example.invalid",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": null,
            "has_accepted_terms": true,
            "completed": true
          }
        ]
      },
      "signing_urls": [
        {
          "signer_id": "66b2f0c9a1b2c3d4e5f6a7b8",
          "url": "https://app.assinafy.com.br/sign/66b2f0e1c3a4d5e6f7a8b9c0?email=signer11%40example.invalid"
        }
      ]
    },
    "pages": [
      {
        "id": "66b2f12ad4e5f6a7b8c9d0e1",
        "number": 1,
        "height": 2200,
        "width": 1700,
        "download_url": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/pages/66b2f12ad4e5f6a7b8c9d0e1/download"
      },
      {
        "id": "66b2f12ad4e5f6a7b8c9d0e2",
        "number": 2,
        "height": 2200,
        "width": 1700,
        "download_url": "https://api.assinafy.com.br/v1/documents/66b2f0e1c3a4d5e6f7a8b9c0/pages/66b2f12ad4e5f6a7b8c9d0e2/download"
      }
    ],
    "type": "Document"
  },
  "account_id": "65f1c2a9b3e4d5f6"
}
```

Responses from the app: `200` with `{ "outcome": "synced" | "ignored" | "failed" }` once the delivery authenticates (the periodic sync retries already tracked records; opening the contract panel discovers terms after a failed first contract event), `401` with `{ "outcome": "unauthorized" }` for an unknown token or a missing or invalid signature.

## Error behavior in the app

A successful estimate does not reserve the daily free-plan email quota. HTTP 429 with `FreePlanEmailLimit` (no room left now) or `FreePlanEmailLimitExceeded` (more invitations than the whole daily limit) maps to `EMAIL_LIMIT_REACHED`. The app records a definite refusal on each claimed PDF and does not retry. Other 429 responses map to `RATE_LIMITED`.

A 409 carrying `code: "CreditCeilingExceeded"` is a definite refusal before charging and maps to `COST_CHANGED`. Other billable 409s, including `IdempotencyKeyInUse`, remain `UNCERTAIN`. A 403 `InsufficientScope` maps to `INSUFFICIENT_SCOPE` even when an intermediary drops `WWW-Authenticate`; the challenge supplies the missing scope when present. No raw refusal body is returned or stored.

`ValidationError` becomes `INVALID_INPUT`. HTTP 401 becomes `RECONNECT_REQUIRED`; 403 with an `insufficient_scope` challenge becomes `INSUFFICIENT_SCOPE`; `PlanRestricted` becomes `PLAN_RESTRICTED` and `FreePlanSignerLimit` becomes `SIGNER_LIMIT_REACHED`. Other 403 responses become `FORBIDDEN`. HTTP 404 is `NOT_FOUND`. Other definitive 4xx rejections become `PROVIDER_REJECTED` with a sanitized provider message.

Timeouts, network failures, 5xx and HTTP 408 are `PROVIDER_UNAVAILABLE` for reads and ordinary mutations, and `UNCERTAIN` for billable calls. Other HTTP 409 responses and unexpected billable responses also become `UNCERTAIN`. The SENDING record is kept for reconciliation. A confirmed provider send remains successful even if the subsequent Twenty update fails.

A document that Assinafy reports as `failed` after confirmed sending or assignment remains `UNKNOWN` with `DOCUMENT_PROCESSING_FAILED` and continues polling; it may later become `certificated`. A definite unsent failure remains `FAILED`. Existing records with send evidence and no recorded local error receive the same recovery behavior. Neither recovery path makes an assigned document eligible for draft deletion.

Contract reads treat HTTP 404 with `NoContractTerms` as absent terms. A 404 without that code becomes `NOT_FOUND` and keeps the stored terms. Contract routes map a stale local revision or HTTP 409 to `CONTRACT_CHANGED`, and a 403 without the insufficient-scope code or challenge to `CONTRACT_UNAVAILABLE`. Contract mutations disable SDK retries. A lost, timed-out, server-error or malformed success response becomes `CONTRACT_UNCERTAIN`; the member must refresh before continuing. `updated_at` and the renewal `term` remain the original preconditions, so refreshing does not replay the mutation. Other definitive rejections retain the shared error mapping above.

The app's member POST routes expose the `{ ok, ... }` envelope described in [SETUP.md](../SETUP.md#request-flow), with HTTP 200. They do not expose the provider's raw response body. Member-visible messages are selected in Brazilian Portuguese by `get-error-message.util.ts`; persistent status-only messages are selected by `get-status-hints.util.ts`.
