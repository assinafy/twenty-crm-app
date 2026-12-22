import { setTimeout } from 'node:timers/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findDocumentRecord, readPendingUploads, waitUntilProcessed } from 'src/__tests__/e2e/e2e-flows';
import {
  clearApiKey,
  type E2eApp,
  findE2eApp,
  frontEndToken,
  useSimulatorApiKey,
} from 'src/__tests__/e2e/e2e-twenty';
import { graphql } from 'src/__tests__/e2e/graphql';
import { poll } from 'src/__tests__/e2e/poll';
import { simulator } from 'src/__tests__/e2e/simulator-client';
import { createCrmFixtures, type CrmFixtures } from 'src/__tests__/integration/crm-fixtures';
import { callRoute, findLogicFunctionId, runCleanup } from 'src/__tests__/integration/twenty-api';
import { costEstimate } from 'src/services/__tests__/service-fixtures';
import { SEND_FOR_SIGNATURE_WORKFLOW_ACTION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

type WorkflowOutput = {
  ok: boolean;
  documentRecordId: string | null;
  status: string | null;
  errorCode: string | null;
  errorMessage: string | null;
};

const cleanup: Array<() => Promise<unknown>> = [];
let app: E2eApp;
let crm: CrmFixtures;
let token: string;

// A draft workflow whose manual trigger runs the app's workflow action with `input`.
const createWorkflow = async (name: string, input: Record<string, unknown>): Promise<string> => {
  const { createCoreWorkflow: workflow } = await graphql<{ createCoreWorkflow: { id: string } }>(
    'graphql',
    'mutation ($input: CreateCoreWorkflowInput!) { createCoreWorkflow(input: $input) { id } }',
    { input: { name } },
  );
  cleanup.push(() => graphql('graphql', 'mutation ($input: DeleteCoreWorkflowsInput!) { deleteCoreWorkflows(input: $input) { id } }', { input: { coreWorkflowIds: [workflow.id] } }));

  const { coreWorkflowVersionsByCoreWorkflowId: versions } = await poll(
    () =>
      graphql<{ coreWorkflowVersionsByCoreWorkflowId: Array<{ id: string; status: string }> }>(
        'graphql',
        'query ($id: UUID!) { coreWorkflowVersionsByCoreWorkflowId(coreWorkflowId: $id) { id status } }',
        { id: workflow.id },
      ),
    ({ coreWorkflowVersionsByCoreWorkflowId: drafts }) => drafts.some(({ status }) => status === 'DRAFT'),
    { timeoutMs: 20_000, label: 'the draft workflow version' },
  );
  const workflowVersionId = versions.find(({ status }) => status === 'DRAFT')?.id ?? '';

  await graphql(
    'graphql',
    'mutation ($input: UpdateCoreWorkflowVersionTriggerInput!) { updateCoreWorkflowVersionTrigger(input: $input) { trigger } }',
    { input: { coreWorkflowVersionId: workflowVersionId, trigger: { name: 'Manual', type: 'MANUAL', settings: { outputSchema: {} } } } },
  );
  await graphql(
    'graphql',
    'mutation ($input: CreateCoreWorkflowVersionStepInput!) { createCoreWorkflowVersionStep(input: $input) { stepsDiff } }',
    {
      input: {
        coreWorkflowVersionId: workflowVersionId,
        stepType: 'LOGIC_FUNCTION',
        parentStepId: 'trigger',
        defaultSettings: {
          input: {
            logicFunctionId: findLogicFunctionId(app, SEND_FOR_SIGNATURE_WORKFLOW_ACTION_UNIVERSAL_IDENTIFIER),
            logicFunctionInput: input,
          },
        },
      },
    },
  );
  // The worker memoizes metadata for 10 seconds, independently of the API process that created this workflow.
  await setTimeout(11_000);
  return workflowVersionId;
};

// Runs the version as the member and returns the action's output once the run ends.
const runWorkflow = async (workflowVersionId: string): Promise<WorkflowOutput> => {
  const { runCoreWorkflowVersion } = await graphql<{ runCoreWorkflowVersion: { workflowRunId: string } }>(
    'graphql',
    'mutation ($input: RunCoreWorkflowVersionInput!) { runCoreWorkflowVersion(input: $input) { workflowRunId } }',
    { input: { coreWorkflowVersionId: workflowVersionId } },
  );
  type Run = {
    status: string;
    state: { stepInfos: Record<string, { status: string; result?: WorkflowOutput; error?: string }> } | null;
  };
  const { workflowRuns } = await poll(
    () =>
      graphql<{ workflowRuns: { edges: Array<{ node: Run }> } }>(
        'graphql',
        'query ($id: UUID!) { workflowRuns(filter: { id: { eq: $id } }) { edges { node { status state } } } }',
        { id: runCoreWorkflowVersion.workflowRunId },
      ),
    ({ workflowRuns: runs }) => ['COMPLETED', 'FAILED'].includes(runs.edges[0]?.node.status ?? ''),
    { timeoutMs: 180_000, intervalMs: 2_000, label: 'the workflow run to end' },
  );
  const run = workflowRuns.edges[0]?.node;
  const step = Object.entries(run?.state?.stepInfos ?? {}).find(([id]) => id !== 'trigger')?.[1];
  if (!step?.result) throw new Error(`The workflow run ended ${run?.status} without an action result: ${step?.error ?? 'no step'}`);
  return step.result;
};

// Workflow steps run in Twenty's worker, whose workspace cache memoizes reads for 10 s (MEMOIZER_TTL_MS): for that long
// it may still hand the action the API key value an earlier scenario cleared, and the action answers NOT_CONNECTED
// before any Assinafy call, or the new key with the cleared account id, and the action answers ACCOUNT_REQUIRED from the
// workspace lookup (the sandbox key reaches several workspaces), before any upload. Such a run changes nothing, so it is
// run again until the worker sees both variables.
const STALE_VARIABLE_CODES = new Set(['NOT_CONNECTED', 'ACCOUNT_REQUIRED']);
const runWorkflowOnceConnected = (workflowVersionId: string): Promise<WorkflowOutput> =>
  poll(
    () => runWorkflow(workflowVersionId),
    (output) => !STALE_VARIABLE_CODES.has(output.errorCode ?? ''),
    { timeoutMs: 60_000, intervalMs: 2_000, label: 'the workflow worker to see the API key' },
  );

beforeAll(async () => {
  app = await findE2eApp();
  crm = await createCrmFixtures(cleanup);
  token = await frontEndToken(app);
  await useSimulatorApiKey(app);
});

afterAll(async () => {
  await runCleanup(cleanup);
  await clearApiKey(app);
});

const baseInput = () => ({
  attachment: crm.pdfAttachment.id,
  signers: [crm.person.id],
  person: crm.person.id,
  expiresInDays: 1,
});

describe('workflow action', () => {
  it('sends the attached PDF to the CRM signer and returns the created record', async () => {
    const versionId = await createWorkflow('Assinafy E2E', { ...baseInput(), name: 'Fluxo E2E', maxCredits: 1000 });
    const mark = await simulator.mark();

    const output = await runWorkflowOnceConnected(versionId);

    expect(output).toMatchObject({ ok: true, status: 'PENDING_SIGNATURE', documentRecordId: expect.any(String), errorCode: null });
    const record = await findDocumentRecord(output.documentRecordId ?? '');
    expect(record).toMatchObject({ name: 'Fluxo E2E', status: 'PENDING_SIGNATURE', personId: crm.person.id, signerCount: 1 });
    const log = await simulator.logSince(mark);
    expect(log.filter(({ method, path }) => method === 'POST' && path === `/v1/documents/${record?.assinafyDocumentId}/assignments`)).toEqual([
      expect.objectContaining({ status: 200 }),
    ]);

    await waitUntilProcessed(record?.assinafyDocumentId ?? '', 'pending_signature');
    expect(await callRoute('/s/assinafy/documents/cancel', token, { documentRecordId: output.documentRecordId })).toMatchObject({
      ok: true,
      status: 'CANCELLED',
    });
  });

  it.each([true, false])('refuses a paid send with maxCredits 0 (sufficient balance: %s) and cleans up without sending', async (sufficient) => {
    // A fixed paid estimate tests the credit ceiling independently of the sandbox plan and balance.
    await simulator.addFaults([{
      method: 'POST', pathRegex: '^/v1/documents/[^/]+/assignments/estimate-cost$', phase: 'before', times: 1,
      action: { status: 200, body: { status: 200, message: '', data: costEstimate({
        credits: 0.45, total_credits: 0.45, has_sufficient_resources: sufficient,
        blocking_reason: sufficient ? null : 'InsufficientCredits',
      }) } },
    }]);
    try {
      const versionId = await createWorkflow('Assinafy E2E limite', { ...baseInput(), verificationMethod: 'WhatsApp', maxCredits: 0 });
      const mark = await simulator.mark();
      const output = await runWorkflowOnceConnected(versionId);
      expect(output).toMatchObject({
        ok: false,
        errorCode: sufficient ? 'COST_LIMIT_EXCEEDED' : 'INSUFFICIENT_RESOURCES',
        documentRecordId: null,
      });
      const log = await simulator.logSince(mark);
      expect(log.filter(({ method, path }) => method === 'POST' && path.endsWith('/assignments'))).toEqual([]);
      const [upload] = log.filter(({ method, path }) => method === 'POST' && /^\/v1\/accounts\/[^/]+\/documents$/.test(path));
      expect(upload).toMatchObject({ status: 200 });
      const deletes = log.filter(({ method }) => method === 'DELETE');
      expect(deletes).toMatchObject([{ unassignedOnly: true }]);
      const uploadId = /^\/v1\/documents\/([^/]+)$/.exec(deletes[0]?.path ?? '')?.[1] ?? '';
      const pending = (await readPendingUploads(app.id)).map(({ documentId }) => documentId);
      // Deleted right away, or (400: Assinafy is still processing it) kept on the pending-upload list for the purge.
      expect([
        { status: 200, pending: false },
        { status: 400, pending: true },
      ]).toContainEqual({ status: deletes[0]?.status, pending: pending.includes(uploadId) });
    } finally {
      await simulator.clearFaults();
    }
  });
});
