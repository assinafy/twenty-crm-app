import { defineFrontComponent } from 'twenty-sdk/define';
import { useToolCall, useToolCallApproval, useTranslate } from 'twenty-sdk/front-component';
import { Callout } from 'twenty-ui/components';
import { ApprovalCard } from 'twenty-ui/components/feedback';
import { Loader } from 'twenty-ui/primitives/feedback';

import { SIGNATURE_REQUEST_TOOL_CALL_FRONT_COMPONENT_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { AppButton } from 'src/front-components/components/app-button';
import { ErrorCallout } from 'src/front-components/components/error-callout';
import { FIELD_STYLES } from 'src/front-components/components/field-styles';
import { SendFlow } from 'src/front-components/components/send-flow';
import { parseToolCallProposal } from 'src/front-components/utils/parse-tool-call-proposal.util';

// Renders a propose-signature-request call as the send flow, prefilled. Only the user's own click sends it.
const SignatureRequestToolCall = () => {
  const { t } = useTranslate();
  const toolCall = useToolCall();
  const { approve, reject, canAnswer, pendingDecision } = useToolCallApproval();

  if (toolCall === null) {
    return null;
  }

  if (toolCall.status === 'approval-requested' || toolCall.status === 'approval-responded') {
    return (
      <ApprovalCard
        title={t('Preparar rascunho de assinatura?')}
        hint={t('O assistente consultará os dados do registro. Nenhum convite será enviado e não haverá cobrança.')}
        actions={
          <>
            <AppButton variant="outline" disabled={!canAnswer} loading={pendingDecision === 'reject'} onClick={() => reject()}>
              {t('Recusar')}
            </AppButton>
            <AppButton disabled={!canAnswer} loading={pendingDecision === 'approve'} onClick={() => approve()}>
              {t('Preparar rascunho')}
            </AppButton>
          </>
        }
      >
        {typeof toolCall.input?.name === 'string' && <p style={FIELD_STYLES.text}>{toolCall.input.name}</p>}
      </ApprovalCard>
    );
  }

  if (toolCall.status === 'output-error' || toolCall.status === 'output-denied') {
    return (
      <div role="alert" style={FIELD_STYLES.container}>
        <Callout
          status="error"
          title={t('Não foi possível continuar')}
          description={t('O assistente não conseguiu preparar esta solicitação de assinatura.')}
          fullWidth
        />
      </div>
    );
  }

  if (toolCall.status !== 'output-available') {
    return (
      <div role="status" style={{ ...FIELD_STYLES.container, ...FIELD_STYLES.row }}>
        <Loader />
        <p style={FIELD_STYLES.muted}>{t('Preparando uma solicitação de assinatura…')}</p>
      </div>
    );
  }

  const parsed = parseToolCallProposal(toolCall.output);

  return (
    <div style={FIELD_STYLES.container}>
      {parsed.ok ? (
        <>
          <p style={FIELD_STYLES.muted}>
            {t('Revise esta proposta. Nada é enviado até você confirmar o custo e selecionar Enviar para assinatura.')}
          </p>
          <SendFlow recordId={parsed.proposal.recordId} proposal={parsed.proposal} />
        </>
      ) : (
        <ErrorCallout error={parsed.error} />
      )}
    </div>
  );
};

export default defineFrontComponent({
  universalIdentifier: SIGNATURE_REQUEST_TOOL_CALL_FRONT_COMPONENT_UNIVERSAL_IDENTIFIER,
  name: 'signature-request-tool-call',
  description: 'Mostra uma solicitação de assinatura proposta pelo assistente de IA para o usuário revisar e enviar.',
  component: SignatureRequestToolCall,
});
