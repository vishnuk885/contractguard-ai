import { useQuery } from '@tanstack/react-query';
import { ContractAnalysisRecord } from '../../../shared/types.ts';
import { apiRequest } from '../services/api.ts';
import { API_ENDPOINTS } from '../services/api/endpoints.ts';

export function useAnalysisList() {
  return useQuery({
    queryKey: ['analyses-list'],
    queryFn: () =>
      apiRequest<{ analyses: Array<ContractAnalysisRecord & { documentName: string }> }>(
        API_ENDPOINTS.analysis.list
      ),
  });
}

export function useAnalysisDetail(analysisId?: string) {
  return useQuery({
    queryKey: ['analysis', analysisId],
    enabled: Boolean(analysisId),
    queryFn: () =>
      apiRequest<{ analysis: ContractAnalysisRecord }>(API_ENDPOINTS.analysis.byId(analysisId!)),
  });
}
