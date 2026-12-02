import { useQuery } from '@tanstack/react-query';
import {
  ContractAnalysisRecord,
  DisagreementRecord,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import { apiRequest } from '../services/api.ts';
import { API_ENDPOINTS } from '../services/api/endpoints.ts';

export function useVerificationDetail(analysisId?: string) {
  return useQuery({
    queryKey: ['verification', analysisId],
    enabled: Boolean(analysisId),
    queryFn: () =>
      apiRequest<{
        verification: VerificationResultRecord | null;
        analysis: ContractAnalysisRecord;
        disagreements?: DisagreementRecord[];
      }>(API_ENDPOINTS.verification.byAnalysis(analysisId!)),
  });
}
