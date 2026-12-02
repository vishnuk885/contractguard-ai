import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  GitBranch,
  HelpCircle,
  Layers,
  ShieldCheck,
  SkipForward,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { OrchestrationNodeRecord } from '../../../../shared/types.ts';

interface WorkflowVisualDAGProps {
  nodes: OrchestrationNodeRecord[];
  selectedStageId: string | null;
  onSelectNode: (node: OrchestrationNodeRecord) => void;
}

interface PositionedNode {
  node: OrchestrationNodeRecord;
  x: number;
  y: number;
}

const NODE_WIDTH = 216;
const NODE_HEIGHT = 86;

function getStageStatusStyle(node: OrchestrationNodeRecord) {
  const isVerificationStage =
    node.stageType === 'MULTI_MODEL_VERIFICATION' ||
    node.stageType === 'THIRD_MODEL_ADJUDICATION';

  if (node.status === 'RUNNING') {
    return {
      card: 'border-[#246BFD] bg-[#246BFD]/10 dark:bg-[#246BFD]/20 shadow-sm',
      text: 'text-[#246BFD] dark:text-[#19D5E8]',
      edge: '#246BFD',
      Icon: Clock,
    };
  }
  if (node.status === 'FAILED') {
    return {
      card: 'border-[#E5484D] bg-[#E5484D]/10 dark:bg-[#E5484D]/18',
      text: 'text-[#E5484D] dark:text-[#F87171]',
      edge: '#E5484D',
      Icon: AlertCircle,
    };
  }
  if (node.status === 'AWAITING_CLARIFICATION' || node.status === 'AWAITING_AUTH') {
    return {
      card: 'border-[#F97316] bg-[#F97316]/12 dark:bg-[#F97316]/20',
      text: 'text-[#F97316] dark:text-[#FB923C]',
      edge: '#F97316',
      Icon: HelpCircle,
    };
  }
  if (node.status === 'COMPLETED' && isVerificationStage) {
    return {
      card: 'border-[#7957FF] bg-[#7957FF]/10 dark:bg-[#7957FF]/20',
      text: 'text-[#7957FF] dark:text-[#A78BFA]',
      edge: '#7957FF',
      Icon: ShieldCheck,
    };
  }
  if (node.status === 'COMPLETED') {
    return {
      card: 'border-[#13C7A5] bg-[#13C7A5]/10 dark:bg-[#13C7A5]/18',
      text: 'text-[#13A878] dark:text-[#34D399]',
      edge: '#13C7A5',
      Icon: CheckCircle2,
    };
  }
  if (node.status === 'SKIPPED') {
    return {
      card: 'border-[#96A7CC]/45 bg-[#F5F7FC] dark:bg-[#0B1230]/80 opacity-75',
      text: 'text-[#5A6786] dark:text-[#96A7CC]',
      edge: '#96A7CC',
      Icon: SkipForward,
    };
  }
  return {
    card: 'border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E]',
    text: 'text-[#5A6786] dark:text-[#96A7CC]',
    edge: '#96A7CC',
    Icon: Clock,
  };
}

export function WorkflowVisualDAG({
  nodes,
  selectedStageId,
  onSelectNode,
}: WorkflowVisualDAGProps) {
  const [zoom, setZoom] = useState(1);

  const layout = useMemo(() => {
    if (!nodes.length) {
      return { positioned: [] as PositionedNode[], width: 800, height: 300, byId: new Map<string, PositionedNode>() };
    }

    // Group into topological columns using dependency depth while stacking parallel lanes vertically
    const depthMap = new Map<string, number>();
    const getDepth = (id: string, visited = new Set<string>()): number => {
      if (depthMap.has(id)) return depthMap.get(id)!;
      if (visited.has(id)) return 0;
      visited.add(id);
      const n = nodes.find((x) => x.stageId === id);
      if (!n || n.dependencies.length === 0) {
        depthMap.set(id, 0);
        return 0;
      }
      const d = Math.max(...n.dependencies.map((dep) => getDepth(dep, visited) + 1));
      depthMap.set(id, d);
      return d;
    };

    nodes.forEach((n) => getDepth(n.stageId));

    const columns = new Map<number, OrchestrationNodeRecord[]>();
    for (const n of nodes) {
      const col = depthMap.get(n.stageId) ?? 0;
      const arr = columns.get(col) || [];
      arr.push(n);
      columns.set(col, arr);
    }

    const colKeys = Array.from(columns.keys()).sort((a, b) => a - b);
    const maxRows = Math.max(...Array.from(columns.values()).map((c) => c.length), 1);
    const canvasHeight = Math.max(360, maxRows * (NODE_HEIGHT + 28) + 64);
    const colGap = 276;
    const canvasWidth = Math.max(920, colKeys.length * colGap + 80);

    const positioned: PositionedNode[] = [];
    const byId = new Map<string, PositionedNode>();

    for (const colIdx of colKeys) {
      const colNodes = columns.get(colIdx) || [];
      const totalColHeight = colNodes.length * NODE_HEIGHT + (colNodes.length - 1) * 24;
      const startY = Math.max(32, (canvasHeight - totalColHeight) / 2);
      const x = 32 + colIdx * colGap;

      colNodes.forEach((node, rowIdx) => {
        const y = startY + rowIdx * (NODE_HEIGHT + 24);
        const p = { node, x, y };
        positioned.push(p);
        byId.set(node.stageId, p);
      });
    }

    return { positioned, width: canvasWidth, height: canvasHeight, byId };
  }, [nodes]);

  return (
    <div className="rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] overflow-hidden shadow-xs">
      {/* Header & Legend */}
      <div className="px-5 py-3.5 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-[#246BFD] dark:text-[#19D5E8]" />
          <h2 className="text-sm font-display font-bold text-[#0B1230] dark:text-[#F1F5FD]">
            Orchestration DAG
          </h2>
          <span className="text-xs font-mono text-[#5A6786] dark:text-[#96A7CC]">
            ({nodes.length} nodes)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono">
          <span className="text-[#246BFD] dark:text-[#19D5E8]">● Running</span>
          <span className="text-[#13A878] dark:text-[#34D399]">● Completed</span>
          <span className="text-[#7957FF] dark:text-[#A78BFA]">● Verification</span>
          <span className="text-[#F97316] dark:text-[#FB923C]">● Clarification / Auth</span>
          <span className="text-[#E5484D] dark:text-[#F87171]">● Failed</span>
          <span className="text-[#5A6786] dark:text-[#96A7CC]">● Pending / Skipped</span>

          <div className="flex items-center gap-1 border border-[#E2E8F4] dark:border-[#1E2A4A] rounded-md px-1 py-0.5 ml-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.1).toFixed(2))))}
              className="p-1 hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] rounded"
              aria-label="Zoom out DAG"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-1.5 text-[11px] tabular-nums"
              title="Reset zoom"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
              className="p-1 hover:bg-[#F5F7FC] dark:hover:bg-[#15204B] rounded"
              aria-label="Zoom in DAG"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable DAG Canvas */}
      <div className="overflow-x-auto bg-[#F5F7FC]/65 dark:bg-[#070B1E]/75 p-2">
        <div
          className="relative origin-top-left transition-transform duration-150"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `scale(${zoom})`,
            marginBottom: zoom < 1 ? `${(zoom - 1) * layout.height}px` : undefined,
          }}
        >
          {/* SVG Connectors */}
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 pointer-events-none"
            aria-hidden="true"
          >
            {layout.positioned.map(({ node, x, y }) =>
              node.dependencies.map((depId) => {
                const parent = layout.byId.get(depId);
                if (!parent) return null;
                const x1 = parent.x + NODE_WIDTH;
                const y1 = parent.y + NODE_HEIGHT / 2;
                const x2 = x;
                const y2 = y + NODE_HEIGHT / 2;
                const cx = (x1 + x2) / 2;
                const style = getStageStatusStyle(node);
                const isConditional = node.executionType === 'conditional';
                return (
                  <path
                    key={`${depId}->${node.stageId}`}
                    d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={style.edge}
                    strokeOpacity={node.status === 'PENDING' || node.status === 'SKIPPED' ? 0.35 : 0.72}
                    strokeWidth={node.stageId === selectedStageId ? 2.8 : 1.9}
                    strokeDasharray={isConditional ? '5 4' : undefined}
                  />
                );
              })
            )}
          </svg>

          {/* Interactive Stage Nodes */}
          {layout.positioned.map(({ node, x, y }) => {
            const style = getStageStatusStyle(node);
            const Icon = style.Icon;
            const isSelected = selectedStageId === node.stageId;
            return (
              <button
                key={node.stageId}
                type="button"
                onClick={() => onSelectNode(node)}
                style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT }}
                className={`absolute text-left rounded-xl border p-3 transition-all flex flex-col justify-between ${style.card} ${
                  isSelected
                    ? 'ring-2 ring-[#246BFD] dark:ring-[#19D5E8] scale-[1.02] z-10'
                    : 'hover:shadow-md'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold uppercase ${style.text}`}>
                    <Icon className="w-3 h-3 shrink-0" />
                    <span className="truncate">{node.status.replace(/_/g, ' ')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#5A6786] dark:text-[#96A7CC] shrink-0">
                    {node.parallelGroup && <Layers className="w-3 h-3 text-[#246BFD] dark:text-[#19D5E8]" />}
                    {node.executionType}
                  </span>
                </div>

                <div className="text-xs font-semibold text-[#0B1230] dark:text-[#F1F5FD] leading-tight line-clamp-2">
                  {node.label}
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#5A6786] dark:text-[#96A7CC] tabular-nums">
                  <span className="truncate">
                    {node.selectedProvider
                      ? `${node.selectedProvider}:${node.selectedModel}`
                      : node.selectedModel || 'Deterministic'}
                  </span>
                  <span className="shrink-0">
                    {node.durationMs !== null && node.durationMs !== undefined ? `${node.durationMs}ms` : '—'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
