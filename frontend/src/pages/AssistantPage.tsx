import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ContractAssistantPanel } from '../components/ContractAssistantPanel.tsx';
import { PageHeader } from '../components/UIPrimitives.tsx';

export function AssistantPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const initialContractId = searchParams.get('contractId') || '';

  return (
    <div className="space-y-4">
      <PageHeader title={t('assistant.title')} subtitle={t('assistant.subtitle')} />
      <ContractAssistantPanel mode="full" fixedContractId={initialContractId || null} />
    </div>
  );
}
