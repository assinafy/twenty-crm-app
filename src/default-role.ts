import {
  defineApplicationRole,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
  SystemPermissionFlag,
} from 'twenty-sdk/define';

import {
  ASSINAFY_DOCUMENT_OBJECT_UNIVERSAL_IDENTIFIER,
  DEFAULT_ROLE_UNIVERSAL_IDENTIFIER,
} from 'src/constants/universal-identifiers';

const readOnly = (objectUniversalIdentifier: string) => ({
  objectUniversalIdentifier,
  canReadAllRecords: true,
  canCreateAllRecords: false,
  canUpdateAllRecords: false,
  canSoftDeleteAllRecords: false,
  canDestroyAllRecords: false,
});

export default defineApplicationRole({
  universalIdentifier: DEFAULT_ROLE_UNIVERSAL_IDENTIFIER,
  label: 'Assinafy',
  description:
    'Lê pessoas, empresas, oportunidades e seus anexos para preparar solicitações de assinatura e gerencia os registros de Documentos Assinafy. Não pode alterar nem excluir dados do CRM.',
  canUpdateAllSettings: false,
  canAccessAllTools: false,
  canBeAssignedToUsers: false,
  canBeAssignedToAgents: false,
  canBeAssignedToApiKeys: false,
  recordsPermissions: {
    canReadAllRecords: false,
    canCreateAllRecords: false,
    canUpdateAllRecords: false,
    canSoftDeleteAllRecords: false,
    canDestroyAllRecords: false,
    objects: [
      readOnly(STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier),
      readOnly(STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier),
      readOnly(STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier),
      readOnly(STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.attachment.universalIdentifier),
      {
        objectUniversalIdentifier: ASSINAFY_DOCUMENT_OBJECT_UNIVERSAL_IDENTIFIER,
        canReadAllRecords: true,
        canCreateAllRecords: true,
        canUpdateAllRecords: true,
        canSoftDeleteAllRecords: true,
        canDestroyAllRecords: false,
      },
    ],
  },
  permissionFlagUniversalIdentifiers: [SystemPermissionFlag.UPLOAD_FILE],
});
