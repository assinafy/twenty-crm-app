import { afterAll, expect, it } from 'vitest';

import { findDocumentRecord, pdfRequest, prepare, sendBody } from 'src/__tests__/e2e/e2e-flows';
import { clearApiKey, findE2eApp, frontEndToken, runCronUntilEndpoints, useSimulatorApiKey } from 'src/__tests__/e2e/e2e-twenty';
import { scriptedReply as reply, simulator } from 'src/__tests__/e2e/simulator-client';
import { createCrmFixtures } from 'src/__tests__/integration/crm-fixtures';
import { callRoute, runCleanup, setAppVariable } from 'src/__tests__/integration/twenty-api';
import { ASSINAFY_WEBHOOK_EMAIL_VARIABLE } from 'src/constants/assinafy';
import { type DocumentSummary } from 'src/types/document-summary';

const DOCUMENT_ID = 'pdf-replaced-signer';
const cleanup: Array<() => Promise<unknown>> = [];

const assignmentFor = (id: string, name: string) => ({
  id: 'assignment-one', method: 'virtual', signing_urls: [{ signer_id: id, url: null }],
  signers: [{
    id, full_name: name, email: `${id}@example.invalid`, verification_method: 'Email', notification_methods: ['Email'],
    notified: true, completed: false,
  }],
});

afterAll(async () => {
  await runCleanup(cleanup);
  await simulator.clearFaults();
});

it('sends a PDF once with its idempotency key and shows the signer who replaced another', async () => {
  const app = await findE2eApp();
  const token = await frontEndToken(app);
  const crm = await createCrmFixtures(cleanup);
  const accountId = process.env.ASSINAFY_SANDBOX_ACCOUNT_ID;
  const draft = { id: DOCUMENT_ID, account_id: accountId, status: 'metadata_ready', assignment: null };
  const scripted = (document: object) => [
    reply('GET', '^/v1/accounts$', [{ id: accountId, name: 'Empresa' }]),
    reply('POST', '/accounts/[^/]+/documents$', draft),
    reply('GET', `/documents/${DOCUMENT_ID}$`, document),
    reply('GET', '/signers$', [{ id: 'first', full_name: 'Assinante E2E', email: 'e2e-signer@example.invalid' }]),
    reply('POST', '/assignments/estimate-cost$', { documents: 1, total_credits: 0, has_sufficient_resources: true }),
    reply('POST', `/documents/${DOCUMENT_ID}/assignments$`, assignmentFor('first', 'Assinante E2E')),
  ];
  await simulator.addFaults(scripted(draft));
  cleanup.push(() => clearApiKey(app));
  await useSimulatorApiKey(app);

  const request = pdfRequest(crm, 'Troca de signatário');
  const body = sendBody(request, await prepare(token, request));
  const mark = await simulator.mark();
  const sent = await callRoute<DocumentSummary>('/s/assinafy/send', token, body);
  if (!sent.ok) throw new Error(sent.error.code);
  expect(await callRoute('/s/assinafy/send', token, body)).toMatchObject({ ok: true, documentRecordId: sent.documentRecordId });
  expect((await simulator.logSince(mark)).filter(({ path }) => path.endsWith('/assignments'))).toEqual([
    expect.objectContaining({ method: 'POST', status: 200, idempotencyKey: body.requestId }),
  ]);

  cleanup.push(async () => {
    await setAppVariable(app, ASSINAFY_WEBHOOK_EMAIL_VARIABLE, '');
    await runCronUntilEndpoints(app, (endpoints) => endpoints.length === 0, 'the endpoint to be removed');
  });
  await setAppVariable(app, ASSINAFY_WEBHOOK_EMAIL_VARIABLE, 'webhooks-e2e@example.invalid');
  await runCronUntilEndpoints(app, (endpoints) => endpoints.length === 1, 'the endpoint to be registered');

  await simulator.clearFaults();
  await simulator.addFaults(scripted({ ...draft, status: 'pending_signature', assignment: assignmentFor('second', 'Nova Assinante') }));
  expect(await simulator.deliverWebhook('signer_replaced', DOCUMENT_ID)).toMatchObject([
    { status: 200, body: JSON.stringify({ outcome: 'synced' }) },
  ]);
  expect(await findDocumentRecord(sent.documentRecordId)).toMatchObject({
    status: 'PENDING_SIGNATURE', signerCount: 1, signers: [{ id: 'second', name: 'Nova Assinante' }],
  });
});
