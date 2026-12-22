import { type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

import tool from 'src/front-components/signature-request-tool-call.front-component';

const approval = vi.hoisted(() => ({
  approve: vi.fn<() => Promise<void>>(),
  reject: vi.fn<() => Promise<void>>(),
  canAnswer: true,
  pendingDecision: null as string | null,
}));

vi.mock('twenty-sdk/define', () => ({ defineFrontComponent: (config: unknown) => config }));
vi.mock('twenty-sdk/front-component', () => ({
  useTranslate: () => ({ t: (value: string) => value }),
  useToolCall: () => ({ status: approval.canAnswer ? 'approval-requested' : 'approval-responded', input: { name: 'Contrato' } }),
  useToolCallApproval: () => approval,
}));
vi.mock('src/front-components/components/send-flow', () => ({ SendFlow: vi.fn<() => null>() }));
vi.mock('src/front-components/components/error-callout', () => ({ ErrorCallout: vi.fn<() => null>() }));

type Action = ReactElement<{ onClick: () => void; disabled: boolean; loading: boolean }>;
type Card = ReactElement<{ actions: ReactElement<{ children: [Action, Action] }> }>;
const render = (tool as unknown as { component: () => Card }).component;

it('answers only the draft approval and disables both actions while Twenty records the decision', () => {
  const [reject, approve] = render().props.actions.props.children;
  expect(approval.approve).not.toHaveBeenCalled();
  expect(approval.reject).not.toHaveBeenCalled();
  reject.props.onClick();
  expect(approval.reject).toHaveBeenCalledExactlyOnceWith();
  approve.props.onClick();
  expect(approval.approve).toHaveBeenCalledExactlyOnceWith();

  approval.canAnswer = false;
  approval.pendingDecision = 'approve';
  expect(render().props.actions.props.children.map(({ props }) => [props.disabled, props.loading]))
    .toEqual([[true, false], [true, true]]);
});
