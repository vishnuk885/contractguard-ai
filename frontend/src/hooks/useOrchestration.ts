import { useQuery } from '@tanstack/react-query';
import { AIWorkflowRecord, ClarificationRequest } from '../../../shared/types.ts';
import { apiRequest } from '../services/api.ts';
import { API_ENDPOINTS } from '../services/api/endpoints.ts';

export function useOrchestrationWorkflow(analysisId?: string) {
  return useQuery({
    queryKey: ['workflow', analysisId],
    enabled: Boolean(analysisId),
    queryFn: () =>
      apiRequest<{
        workflow: AIWorkflowRecord;
        analysisStatus: string;
        clarificationRequest?: ClarificationRequest | null;
      }>(API_ENDPOINTS.analysis.workflow(analysisId!)),
    refetchInterval: (query) => (query.state.data?.workflow?.overallStatus === 'RUNNING' ? 1500 : false),
  });
}
