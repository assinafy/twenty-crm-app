import { DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL_METHOD } from '@assinafy/sdk';
import { describe, expect, it } from 'vitest';

import { LEAK_SENTINELS } from 'src/__tests__/setup/unit-test-setup';
import { createAssinafyClientFactory } from 'src/assinafy-client/create-assinafy-client-factory';
import { costEstimate, pdfInput, templateInput, resolvedCredential } from 'src/services/__tests__/service-fixtures';
import { estimateSignatureRequest } from 'src/services/estimate-signature-request.service';
import { quoteEnvelope } from 'src/services/quote-envelope.service';
import { upsertSigners } from 'src/services/upsert-signers.service';
import { type AssinafyCredential } from 'src/types/assinafy-credential';
import { type NotificationMethod } from 'src/types/notification-method';
import { type VerificationMethod } from 'src/types/verification-method';
import { buildAssignmentSigners } from 'src/utils/build-assignment-signers.util';
import { buildEstimateSigners } from 'src/utils/build-estimate-signers.util';
import { buildTemplateSigners } from 'src/utils/build-template-signers.util';
import { validateSigners } from 'src/utils/validate-signers.util';

const PAIRINGS: Array<[VerificationMethod, NotificationMethod]> = [
  ['Email', 'Email'],
  ['Whatsapp', 'Whatsapp'],
  ['DigitalCertificate', 'Email'],
  ['DigitalCertificate', 'Whatsapp'],
  ['IdDocumentFaceMatchBasic', 'Email'],
  ['IdDocumentFaceMatchBasic', 'Whatsapp'],
];
const CREDENTIALS: AssinafyCredential[] = [
  { kind: 'apiKey', apiKey: LEAK_SENTINELS[1], configuredAccountId: 'account-1' },
  { kind: 'shared', connectionId: 'connection-1', accessToken: LEAK_SENTINELS[0], scopes: [] },
];

// Exercise the installed SDK transport and validation, rather than substituting resource-method mocks.
describe.each(CREDENTIALS)('signing contract with $kind', (credential) => {
  it.each(PAIRINGS)('%s verification with %s notification follows the PDF, template and envelope contracts', async (verificationMethod, notificationMethod) => {
    const client = createAssinafyClientFactory('https://api.test.invalid/v1')(credential, { accountId: 'account-1' });
    const requests: Array<{ method: string; url: string; body: Record<string, unknown>; idempotencyKey: unknown }> = [];
    client.getAxiosInstance().defaults.adapter = async (config) => {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) as Record<string, unknown> : {};
      const url = config.url ?? '';
      requests.push({ method: config.method ?? '', url, body, idempotencyKey: config.headers.get('Idempotency-Key') });
      const data = url.endsWith('/estimate-cost') ? costEstimate()
        : url.endsWith('/assignments') ? { id: 'assignment-1', signers: [] }
        : url.endsWith('/documents') ? { id: 'document-2' }
        : config.method === 'get' ? []
        : { id: 'signer-1', full_name: 'Ana Exemplo', ...body };
      return { data: { status: 200, message: '', data }, status: 200, statusText: 'OK', headers: {}, config };
    };
    const embedded = verificationMethod === 'Email' || verificationMethod === 'Whatsapp' ? { embedded: true } : {};
    const signers = validateSigners([{
      ...embedded, name: 'Ana Exemplo', email: 'ana@example.invalid', phone: '+5511900000000', governmentId: '529.982.247-25',
      verificationMethod, notificationMethod, roleId: 'role-1',
    }], { source: 'TEMPLATE' });
    const upserted = await upsertSigners(client, signers);
    const [descriptor] = buildEstimateSigners(signers, false);
    const { role_id: _role, ...channel } = descriptor!;

    await client.assignments.estimateCost('document-1', { method: 'virtual', signers: [channel] });
    await client.assignments.create('document-1', { method: 'virtual', signers: buildAssignmentSigners(upserted, false), max_total_credits: 1.35 });
    await client.documents.estimateCostFromTemplate('template-1', [{ ...channel, role_id: 'role-1' }]);
    await client.documents.createFromTemplate('template-1', buildTemplateSigners(upserted, false), { name: 'Contrato', max_total_credits: 1.35, idempotencyKey: 'request-1' });

    const channelPayload = { verification_method: verificationMethod, notification_methods: [notificationMethod] };
    const ordered = verificationMethod === 'DigitalCertificate' ? { step: 1 } : {};
    expect(requests.filter(({ url }) => url.endsWith('/estimate-cost')).map(({ body }) => body.signers)).toEqual([
      [{ ...channelPayload, ...ordered }],
      [{ role_id: 'role-1', ...channelPayload, ...ordered }],
    ]);
    expect(requests.find(({ url }) => url === '/documents/document-1/assignments')?.body).toEqual({
      method: 'virtual', max_total_credits: 1.35, signers: [{ id: 'signer-1', ...channelPayload, ...ordered, ...embedded }],
    });
    expect(requests.find(({ url }) => url === '/accounts/account-1/templates/template-1/documents')?.body).toEqual({
      name: 'Contrato',
      max_total_credits: 1.35,
      signers: [{ role_id: 'role-1', id: 'signer-1', ...channelPayload, ...ordered, ...embedded }],
    });
    expect(requests.find(({ url }) => url.endsWith('/templates/template-1/documents'))?.idempotencyKey).toBe('request-1');
    const update = requests.find(({ method, url }) => method === 'put' && url.endsWith('/signers/signer-1'));
    expect(update?.body ?? null).toEqual(signers[0]?.governmentId ? { government_id: '52998224725' } : null);

    const ids = ['document-1', 'document-2'];
    const { payload } = await quoteEnvelope(resolvedCredential(client), pdfInput({ signers }), ids);
    await client.envelopes.create({ ...payload, max_total_credits: 1.35 }, { idempotencyKey: 'request-2' });
    const envelope = {
      signers: [{ id: 'signer-1', ...channelPayload, ...embedded }],
      documents: ids.map((id) => ({ id, method: 'virtual', signer_ids: ['signer-1'] })),
    };
    expect(requests.at(-2)).toMatchObject({
      method: 'post', url: '/accounts/account-1/envelopes/estimate-cost', body: envelope,
    });
    expect(requests.at(-1)).toMatchObject({
      method: 'post', url: '/accounts/account-1/envelopes', idempotencyKey: 'request-2',
      body: { ...envelope, max_total_credits: 1.35 },
    });
  });

  it.each(['PDF', 'TEMPLATE'] as const)('preserves separate certificate steps in the %s estimate HTTP payload', async (source) => {
    const client = createAssinafyClientFactory('https://api.test.invalid/v1')(credential, { accountId: 'account-1' });
    const bodies: Array<{ signers: Array<{ step: number }> }> = [];
    client.getAxiosInstance().defaults.adapter = async (config) => {
      bodies.push(JSON.parse(config.data as string));
      return { data: { status: 200, message: '', data: costEstimate() }, status: 200, statusText: 'OK', headers: {}, config };
    };
    const signers = validateSigners([
      { name: 'Ana Exemplo', email: 'ana@example.invalid', governmentId: '52998224725', verificationMethod: 'DigitalCertificate', notificationMethod: 'Email', roleId: 'role-1' },
      { name: 'Bia Exemplo', email: 'bia@example.invalid', governmentId: '11144477735', verificationMethod: 'DigitalCertificate', notificationMethod: 'Email', roleId: 'role-2' },
    ], { source: 'TEMPLATE' });
    const input = (source === 'PDF' ? pdfInput : templateInput)({ signers, sequential: false });
    await expect(estimateSignatureRequest(resolvedCredential(client), input, 'document-1')).resolves.toMatchObject({ sufficient: true });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.signers.map(({ step }) => step)).toEqual([1, 2]);
  });

  it('rejects certificate collect estimates and sends before HTTP with the stable SDK code', async () => {
    const client = createAssinafyClientFactory('https://api.test.invalid/v1')(credential, { accountId: 'account-1' });
    let calls = 0;
    client.getAxiosInstance().defaults.adapter = async () => {
      calls += 1;
      throw new Error('unexpected HTTP request');
    };
    const entries = [{ page_id: 'page-1', fields: [] }];

    await expect(client.assignments.estimateCost('document-1', {
      method: 'collect', signers: [{ verification_method: 'DigitalCertificate' }], entries,
    })).rejects.toMatchObject({ errors: { code: DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL_METHOD } });
    await expect(client.assignments.create('document-1', {
      method: 'collect', signers: [{ id: 'signer-1', verification_method: 'DigitalCertificate' }], entries,
    })).rejects.toMatchObject({ errors: { code: DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL_METHOD } });
    expect(calls).toBe(0);
  });
});
