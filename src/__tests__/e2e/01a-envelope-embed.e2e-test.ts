import { afterAll, expect, it } from 'vitest';

import { E2E_TWENTY_URL } from 'src/__tests__/e2e/e2e-constants';
import { findDocumentRecords, pdfRequest, prepare, sendBody } from 'src/__tests__/e2e/e2e-flows';
import { clearApiKey, findE2eApp, frontEndToken, useSimulatorApiKey } from 'src/__tests__/e2e/e2e-twenty';
import { graphql } from 'src/__tests__/e2e/graphql';
import { simulator } from 'src/__tests__/e2e/simulator-client';
import { createCrmFixtures } from 'src/__tests__/integration/crm-fixtures';
import { callRoute, runCleanup } from 'src/__tests__/integration/twenty-api';
import { type DocumentSummary } from 'src/types/document-summary';

const cleanup: Array<() => Promise<unknown>> = [];
const reply = (method: string, pathRegex: string, data: unknown, times?: number) => ({
  method, pathRegex, times, action: { status: 200, body: { status: 200, message: '', data } },
});

afterAll(async () => {
  await runCleanup(cleanup);
  await simulator.clearFaults();
});

it('prepares two PDFs, sends one envelope and opens a session for the verified member', async () => {
  const app = await findE2eApp();
  const token = await frontEndToken(app);
  const crm = await createCrmFixtures(cleanup);
  const annex = await crm.attachPdf();
  const accountId = process.env.ASSINAFY_SANDBOX_ACCOUNT_ID;
  const { currentUser } = await graphql<{ currentUser: { email: string; isEmailVerified: boolean } }>(
    'metadata', '{ currentUser { email isEmailVerified } }',
  );
  expect(currentUser.isEmailVerified).toBe(true);
  const signer = { id: 'embedded-signer', full_name: 'Membro', email: currentUser.email };
  const ids = ['envelope-main', 'envelope-annex'];
  const documents = ids.map((id) => ({ id, account_id: accountId, status: 'metadata_ready', assignment: null }));
  const assignment = {
    id: 'assignment-one', method: 'virtual', signing_urls: [{ signer_id: signer.id, url: null, embedded: true }],
    signers: [{ ...signer, verification_method: 'Email', notification_methods: ['Email'], notified: true, completed: false }],
  };
  const estimate = { documents: 1, total_credits: 0.5, has_sufficient_resources: true };
  const url = 'https://app.assinafy.com.br/embed/test-session';
  await simulator.addFaults([
    reply('GET', '^/v1/accounts$', [{ id: accountId, name: 'Empresa' }]),
    ...documents.map((doc) => reply('POST', '/accounts/[^/]+/documents$', doc, 1)),
    ...documents.map((doc) => reply('GET', '/documents/' + doc.id + '$', doc, 2)),
    reply('GET', '/documents/envelope-main$', { ...documents[0], assignment, status: 'pending_signature' }),
    reply('GET', '/signers$', [signer]),
    reply('POST', '/envelopes/estimate-cost$', estimate),
    reply('POST', '/envelopes$', { id: 'envelope-one', documents }),
    reply('GET', '/embed-origins$', [{ origin: E2E_TWENTY_URL }]),
    reply('POST', '/documents/envelope-main/assignments/assignment-one/signers/embedded-signer/embed-sessions$', {
      url, expires_at: new Date(Date.now() + 300_000).toISOString(),
    }),
    { method: 'POST', pathRegex: '^/v1/', action: { status: 400 } },
  ]);
  cleanup.push(() => clearApiKey(app));
  await useSimulatorApiKey(app);
  const pdf = pdfRequest(crm, 'Envelope de teste');
  const request = {
    ...pdf, source: { ...pdf.source, additionalAttachmentIds: [annex.id] },
    signers: [{ name: signer.full_name, email: signer.email, verificationMethod: 'Email', embedded: true }],
  };
  const prepared = await prepare(token, request);
  expect(prepared.additionalDocumentIds).toEqual([ids[1]]);
  const body = sendBody(request, prepared);
  const mark = await simulator.mark();
  const send = () => callRoute<DocumentSummary>('/s/assinafy/send', token, body);
  const sent = await send();
  if (!sent.ok) throw new Error(sent.error.code);
  const { documentRecordId } = sent;
  expect(await send()).toMatchObject({ ok: true, documentRecordId });
  const rows = await findDocumentRecords({ assinafyEnvelopeId: { eq: 'envelope-one' } });
  expect(rows.map((row) => row.assinafyDocumentId).toSorted()).toEqual(ids.toSorted());
  expect((await simulator.logSince(mark)).filter(({ path }) => path.endsWith('/envelopes'))).toHaveLength(1);
  const refreshed = await callRoute<DocumentSummary>('/s/assinafy/documents/refresh', token, { documentRecordId });
  expect(refreshed.ok && refreshed.signers[0]?.embedded).toBe(true);
  const session = await callRoute<{ url: string }>('/s/assinafy/documents/embed-session', token, { documentRecordId });
  if (!session.ok) throw new Error(session.error.code);
  expect(session.url === E2E_TWENTY_URL + '/assinafy-sign.html#test-session').toBe(true);
  expect(JSON.stringify(await findDocumentRecords({ id: { eq: documentRecordId } })).includes(url)).toBe(false);
});
