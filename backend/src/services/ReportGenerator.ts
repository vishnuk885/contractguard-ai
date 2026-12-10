import { Document as DocxDocument, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import {
  ContractAnalysisRecord,
  DocumentRecord,
  ReviewRecord,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import { AIExecutionRecord, ReportRecord } from '../db/store.ts';
import { ContractCompareResult } from './contractComparisonService.ts';

export type ReportType =
  | 'EXECUTIVE_SUMMARY'
  | 'CONTRACT_ANALYSIS'
  | 'RISK_REGISTER'
  | 'CLAUSE_ANALYSIS'
  | 'OBLIGATION_REPORT'
  | 'MULTI_MODEL_VERIFICATION'
  | 'AI_EXECUTION_REPORT'
  | 'REVIEW_DECISION_REPORT'
  | 'CONTRACT_COMPARISON_REPORT'
  | 'USAGE_COST_REPORT';

export class ReportGenerator {
  static generateReport(params: {
    analysis?: ContractAnalysisRecord | null;
    document?: DocumentRecord | null;
    verification?: VerificationResultRecord | null;
    reviews?: ReviewRecord[];
    executions?: AIExecutionRecord[];
    comparison?: ContractCompareResult | null;
    usageAnalytics?: any;
    template?: ReportType;
    reportType?: ReportType;
    format?: string;
    usageSummary?: any;
    disagreements?: any[];
  }) {
    const reportType = params.template || params.reportType || 'EXECUTIVE_SUMMARY';
    return {
      id: 'rep-' + Math.random().toString(36).slice(2, 9),
      title: `${reportType} — ${params.document?.originalName || 'Contract'}`,
      reportType,
      template: reportType,
      format: params.format || 'json',
      payload: { ...params },
      createdAt: new Date().toISOString(),
    };
  }

  static async buildReportPayload(params: {
    analysis?: ContractAnalysisRecord | null;
    document?: DocumentRecord | null;
    verification?: VerificationResultRecord | null;
    reviews?: ReviewRecord[];
    executions?: AIExecutionRecord[];
    comparison?: ContractCompareResult | null;
    usageAnalytics?: any;
    reportType: ReportType;
  }): Promise<{ title: string; payload: Record<string, unknown> }> {
    const {
      analysis = null,
      document = null,
      verification = null,
      reviews = [],
      executions = [],
      comparison = null,
      usageAnalytics = null,
      reportType,
    } = params;

    const baseInfo = {
      reportType,
      generatedAt: new Date().toISOString(),
      document: document
        ? {
            id: document.id,
            fileName: document.originalName,
            category: document.category,
            sha256: document.sha256,
            pageCount: document.pageCount,
            wordCount: document.wordCount,
          }
        : null,
      analysisId: analysis?.id ?? null,
      analysisStatus: analysis?.status ?? null,
      legalDisclaimer:
        analysis?.legalDisclaimer || 'AI agreement does not guarantee legal correctness.',
      verificationNotice: analysis?.verificationNotice ?? null,
    };

    switch (reportType) {
      case 'EXECUTIVE_SUMMARY':
        return {
          title: `Executive Summary — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            contractMetadata: analysis?.extractedMetadata ?? null,
            riskScoring: analysis?.riskScoring ?? null,
            findingSummary: analysis
              ? {
                  total: analysis.findings.length,
                  critical: analysis.findings.filter((f) => f.severity === 'CRITICAL').length,
                  high: analysis.findings.filter((f) => f.severity === 'HIGH').length,
                  medium: analysis.findings.filter((f) => f.severity === 'MEDIUM').length,
                  low: analysis.findings.filter((f) => f.severity === 'LOW').length,
                }
              : null,
            topRecommendations: (analysis?.findings || []).slice(0, 5).map((f) => ({
              findingId: f.findingId,
              title: f.title,
              severity: f.severity,
              recommendation: f.recommendation,
            })),
            missingClauses: analysis?.missingClauses ?? [],
            humanReviewDecisions: reviews,
          },
        };
      case 'RISK_REGISTER':
        return {
          title: `Risk Register — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            riskScoring: analysis?.riskScoring ?? null,
            findings: analysis?.findings ?? [],
          },
        };
      case 'CLAUSE_ANALYSIS':
        return {
          title: `Clause Analysis Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            clauses: analysis?.clauses ?? [],
            missingClauses: analysis?.missingClauses ?? [],
          },
        };
      case 'OBLIGATION_REPORT':
        return {
          title: `Obligation Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            obligations: analysis?.obligations ?? [],
          },
        };
      case 'MULTI_MODEL_VERIFICATION':
        return {
          title: `Multi-Model Verification Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            verification,
            humanReviewDecisions: reviews,
          },
        };
      case 'AI_EXECUTION_REPORT':
        return {
          title: `AI Execution Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            primaryModel: analysis ? `${analysis.primaryProvider}:${analysis.primaryModel}` : 'N/A',
            verifierModel: analysis?.verifierModel
              ? `${analysis.verifierProvider}:${analysis.verifierModel}`
              : 'Not configured',
            executions,
          },
        };
      case 'REVIEW_DECISION_REPORT':
        return {
          title: `Human Review & Governance Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            riskScoring: analysis?.riskScoring ?? null,
            humanReviewDecisions: reviews,
            findingStatuses: (analysis?.findings || []).map((f) => ({
              findingId: f.findingId,
              title: f.title,
              severity: f.severity,
              verificationStatus: f.verificationStatus,
              reviewStatus: f.reviewStatus,
              reviewedBy: f.reviewedBy || null,
              reviewNotes: f.reviewNotes || null,
              assignedReviewer: f.assignedReviewer || null,
            })),
          },
        };
      case 'CONTRACT_COMPARISON_REPORT':
        return {
          title: comparison
            ? `Comparison: ${comparison.left.name} (v${comparison.left.versionNumber}) vs ${comparison.right.name} (v${comparison.right.versionNumber})`
            : 'Contract Comparison Report',
          payload: {
            ...baseInfo,
            comparison,
          },
        };
      case 'USAGE_COST_REPORT':
        return {
          title: document
            ? `AI Usage & Cost Report — ${document.originalName}`
            : 'Workspace AI Usage & Cost Report',
          payload: {
            ...baseInfo,
            usageSummary: usageAnalytics?.totals ?? null,
            byProvider: usageAnalytics?.byProvider ?? [],
            byModel: usageAnalytics?.byModel ?? [],
            byContract: usageAnalytics?.byContract ?? [],
            byOperation: usageAnalytics?.byOperation ?? [],
            usageRecords: usageAnalytics?.records ?? [],
          },
        };
      case 'CONTRACT_ANALYSIS':
      default:
        return {
          title: `Full Contract Analysis Report — ${document?.originalName || 'Contract'}`,
          payload: {
            ...baseInfo,
            contractMetadata: analysis?.extractedMetadata ?? null,
            riskScoring: analysis?.riskScoring ?? null,
            findings: analysis?.findings ?? [],
            clauses: analysis?.clauses ?? [],
            obligations: analysis?.obligations ?? [],
            missingClauses: analysis?.missingClauses ?? [],
            verification,
            humanReviewDecisions: reviews,
            executions,
          },
        };
    }
  }

  static toCsv(report: ReportRecord): string {
    const payload = report.payload as any;
    const rows: string[][] = [];

    if (Array.isArray(payload.usageRecords)) {
      rows.push([
        'Timestamp',
        'Contract',
        'Category',
        'Operation',
        'Actual Provider',
        'Actual Model',
        'Status',
        'Input Tokens',
        'Output Tokens',
        'Total Tokens',
        'Cost USD',
        'Cost INR',
      ]);
      for (const u of payload.usageRecords) {
        rows.push([
          u.createdAt,
          u.contractName || 'Workspace',
          u.usageCategory,
          u.operation,
          u.actualProvider || u.provider,
          u.actualModel || u.model,
          u.status || 'SUCCESS',
          String(u.inputTokens ?? 'UNKNOWN'),
          String(u.outputTokens ?? 'UNKNOWN'),
          String(u.totalTokens ?? 'UNKNOWN'),
          String(u.effectiveCostUsd ?? 0),
          String(u.effectiveCostInr ?? 0),
        ]);
      }
    } else if (payload.comparison && Array.isArray(payload.comparison.metadataDiffs)) {
      rows.push(['Section', 'Item / Field', 'Left', 'Right', 'Status']);
      for (const m of payload.comparison.metadataDiffs) {
        rows.push(['Metadata', m.label, m.leftValue, m.rightValue, m.changed ? 'CHANGED' : 'SAME']);
      }
      for (const f of payload.comparison.findingDiffs?.newInRight || []) {
        rows.push(['New Finding (Right)', f.title, 'Absent', `${f.severity} (${f.category})`, 'ADDED']);
      }
      for (const f of payload.comparison.findingDiffs?.removedFromLeft || []) {
        rows.push(['Resolved Finding (Left)', f.title, `${f.severity} (${f.category})`, 'Absent', 'REMOVED']);
      }
    } else if (report.reportType === 'REVIEW_DECISION_REPORT' && Array.isArray(payload.humanReviewDecisions)) {
      rows.push(['Review ID', 'Finding ID', 'Decision', 'Prev Severity', 'New Severity', 'Reviewer', 'Justification', 'Date']);
      for (const r of payload.humanReviewDecisions) {
        rows.push([
          r.id,
          r.findingId,
          r.decision,
          r.previousSeverity,
          r.newSeverity,
          r.reviewerName,
          r.justification,
          r.createdAt,
        ]);
      }
    } else if (Array.isArray(payload.findings)) {
      rows.push([
        'Finding ID',
        'Category',
        'Severity',
        'Title',
        'Clause Reference',
        'Page',
        'Evidence Verified',
        'Verification Status',
        'Review Status',
        'Source Quote',
        'Recommendation',
      ]);
      for (const f of payload.findings) {
        rows.push([
          f.findingId,
          f.category,
          f.severity,
          f.title,
          f.clauseReference,
          String(f.pageNumber ?? ''),
          String(f.evidenceVerified),
          f.verificationStatus,
          f.reviewStatus,
          f.sourceQuote,
          f.recommendation,
        ]);
      }
    } else if (Array.isArray(payload.obligations)) {
      rows.push(['Obligation ID', 'Party', 'Description', 'Due/Cadence', 'Clause', 'Priority', 'Source Quote']);
      for (const o of payload.obligations) {
        rows.push([o.obligationId, o.party, o.description, o.dueDateOrCadence, o.clauseReference, o.priority, o.sourceQuote]);
      }
    } else if (Array.isArray(payload.clauses)) {
      rows.push(['Clause ID', 'Title', 'Type', 'Section', 'Page', 'Summary', 'Source Quote']);
      for (const c of payload.clauses) {
        rows.push([c.clauseId, c.title, c.clauseType, c.sectionRef, String(c.pageNumber ?? ''), c.summary, c.sourceQuote]);
      }
    } else if (Array.isArray(payload.executions)) {
      rows.push(['Execution ID', 'Provider', 'Model', 'Role', 'Operation', 'Status', 'Latency (ms)', 'Total Tokens', 'Est Cost (USD)']);
      for (const e of payload.executions) {
        rows.push([
          e.id,
          e.provider,
          e.model,
          e.role,
          e.operation,
          e.status,
          String(e.latencyMs),
          String(e.totalTokens ?? 'UNKNOWN'),
          String(e.estimatedCostUsd ?? 'UNKNOWN'),
        ]);
      }
    } else {
      rows.push(['Key', 'Value']);
      rows.push(['Title', report.title]);
      rows.push(['Report Type', report.reportType]);
      rows.push(['Document', payload.document?.fileName || '']);
      rows.push([
        'Verified Risk Score',
        payload.riskScoring?.verifiedRiskScore !== null && payload.riskScoring?.verifiedRiskScore !== undefined
          ? String(payload.riskScoring.verifiedRiskScore)
          : 'UNAVAILABLE',
      ]);
      rows.push(['Risk Band', String(payload.riskScoring?.riskBand ?? 'NOT_EVALUATED')]);
    }

    return rows
      .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
  }

  static async toPdfBuffer(report: ReportRecord): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const payload = report.payload as any;
      doc.fontSize(18).font('Helvetica-Bold').text('ContractGuardAI Report', { align: 'left' });
      doc.moveDown(0.3);
      doc.fontSize(13).font('Helvetica-Bold').text(report.title);
      doc.fontSize(9).font('Helvetica').fillColor('#475569').text(
        `Report ID: ${report.id} | Type: ${report.reportType} | Generated: ${report.createdAt}`
      );
      doc.moveDown(0.8);
      doc.fillColor('#0f172a');

      if (payload.document) {
        doc.fontSize(11).font('Helvetica-Bold').text('Document Metadata');
        doc.fontSize(9.5).font('Helvetica').text(
          `File: ${payload.document.fileName} | Category: ${payload.document.category} | Pages: ${payload.document.pageCount} | SHA-256: ${payload.document.sha256}`
        );
        doc.moveDown(0.6);
      }

      if (payload.usageSummary) {
        const s = payload.usageSummary;
        doc.fontSize(11).font('Helvetica-Bold').text('AI Usage & Cost Summary');
        doc.fontSize(9.5).font('Helvetica').text(
          `Requests: ${s.totalRequests} (Success: ${s.successfulRequests}, Failed: ${s.failedRequests}) | Total Tokens: ${s.totalTokens} | Cost: $${s.reportedCostUsd} / ₹${s.totalCostInr}`
        );
        doc.moveDown(0.5);
      }

      if (payload.comparison) {
        const cmp = payload.comparison as ContractCompareResult;
        doc.fontSize(11).font('Helvetica-Bold').text('Contract Comparison Summary');
        doc.fontSize(9.5).font('Helvetica').text(
          `Left: ${cmp.left.name} (v${cmp.left.versionNumber}) | Right: ${cmp.right.name} (v${cmp.right.versionNumber}) | Similarity: ${cmp.summary.textSimilarityPercent}% | Word Delta: ${cmp.summary.wordCountDelta}`
        );
        doc.moveDown(0.5);
      }

      if (payload.riskScoring) {
        const scoreLabel =
          payload.riskScoring.verifiedRiskScore !== null &&
          payload.riskScoring.verifiedRiskScore !== undefined
            ? `${payload.riskScoring.verifiedRiskScore}/100`
            : 'UNAVAILABLE';
        doc.fontSize(11).font('Helvetica-Bold').text('Deterministic Risk Score');
        doc.fontSize(9.5).font('Helvetica').text(
          `Verified Score: ${scoreLabel} (${payload.riskScoring.riskBand}) | Excluded Unverified/Rejected: ${payload.riskScoring.excludedFindingCount}`
        );
        doc.fontSize(8.5).fillColor('#475569').text(payload.riskScoring.formulaDescription);
        doc.fillColor('#0f172a').moveDown(0.6);
      }

      if (Array.isArray(payload.findings) && payload.findings.length > 0) {
        doc.fontSize(11).font('Helvetica-Bold').text(`Risk Findings (${payload.findings.length})`);
        doc.moveDown(0.3);
        for (const f of payload.findings) {
          doc.fontSize(10).font('Helvetica-Bold').text(`[${f.severity}] ${f.title} (${f.category})`);
          doc.fontSize(9).font('Helvetica').text(`Clause: ${f.clauseReference} | Verification: ${f.verificationStatus} | Evidence Verified: ${f.evidenceVerified}`);
          doc.fontSize(9).text(`Explanation: ${f.explanation}`);
          doc.fontSize(8.5).fillColor('#334155').text(`Evidence Quote: "${f.sourceQuote}"`);
          doc.fontSize(9).fillColor('#0f172a').text(`Recommendation: ${f.recommendation}`);
          doc.moveDown(0.5);
        }
      }

      if (Array.isArray(payload.obligations) && payload.obligations.length > 0) {
        doc.fontSize(11).font('Helvetica-Bold').text(`Obligations (${payload.obligations.length})`);
        for (const o of payload.obligations) {
          doc.fontSize(9).font('Helvetica').text(`• [${o.priority}] ${o.party}: ${o.description} (${o.dueDateOrCadence})`);
        }
        doc.moveDown(0.5);
      }

      if (Array.isArray(payload.humanReviewDecisions) && payload.humanReviewDecisions.length > 0) {
        doc.fontSize(11).font('Helvetica-Bold').text('Human Review Decisions');
        for (const r of payload.humanReviewDecisions) {
          doc.fontSize(9).font('Helvetica').text(`• ${r.findingId}: ${r.decision} by ${r.reviewerName} — ${r.justification}`);
        }
        doc.moveDown(0.5);
      }

      doc.fontSize(8.5).fillColor('#64748b').text(`Notice: ${payload.legalDisclaimer || 'AI agreement does not guarantee legal correctness.'}`);
      doc.end();
    });
  }

  static async toDocxBuffer(report: ReportRecord): Promise<Buffer> {
    const payload = report.payload as any;
    const children: Paragraph[] = [
      new Paragraph({
        text: report.title,
        heading: HeadingLevel.HEADING_1,
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `Report ID: ${report.id} | Type: ${report.reportType} | Generated: ${report.createdAt}`,
            size: 18,
            color: '475569',
          }),
        ],
      }),
    ];

    if (payload.document) {
      children.push(new Paragraph({ text: 'Document Information', heading: HeadingLevel.HEADING_2 }));
      children.push(
        new Paragraph({
          text: `File: ${payload.document.fileName} | Category: ${payload.document.category} | Pages: ${payload.document.pageCount} | SHA-256: ${payload.document.sha256}`,
        })
      );
    }

    if (payload.usageSummary) {
      const s = payload.usageSummary;
      children.push(new Paragraph({ text: 'AI Usage & Cost Summary', heading: HeadingLevel.HEADING_2 }));
      children.push(
        new Paragraph({
          text: `Requests: ${s.totalRequests} (Success: ${s.successfulRequests}, Failed: ${s.failedRequests}) | Total Tokens: ${s.totalTokens} | Cost: $${s.reportedCostUsd} / ₹${s.totalCostInr}`,
        })
      );
    }

    if (payload.comparison) {
      const cmp = payload.comparison as ContractCompareResult;
      children.push(new Paragraph({ text: 'Contract Comparison Summary', heading: HeadingLevel.HEADING_2 }));
      children.push(
        new Paragraph({
          text: `Left: ${cmp.left.name} (v${cmp.left.versionNumber}) vs Right: ${cmp.right.name} (v${cmp.right.versionNumber}) | Similarity: ${cmp.summary.textSimilarityPercent}% | Word Count Delta: ${cmp.summary.wordCountDelta}`,
        })
      );
    }

    if (payload.riskScoring) {
      const scoreLabel =
        payload.riskScoring.verifiedRiskScore !== null &&
        payload.riskScoring.verifiedRiskScore !== undefined
          ? `${payload.riskScoring.verifiedRiskScore}/100`
          : 'UNAVAILABLE';
      children.push(new Paragraph({ text: 'Deterministic Risk Scoring', heading: HeadingLevel.HEADING_2 }));
      children.push(
        new Paragraph({
          text: `Verified Risk Score: ${scoreLabel} (${payload.riskScoring.riskBand}). ${payload.riskScoring.formulaDescription}`,
        })
      );
    }

    if (Array.isArray(payload.findings)) {
      children.push(new Paragraph({ text: `Findings (${payload.findings.length})`, heading: HeadingLevel.HEADING_2 }));
      for (const f of payload.findings) {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: `[${f.severity}] ${f.title} (${f.category})`, bold: true }),
            ],
          }),
          new Paragraph({ text: `Clause: ${f.clauseReference} | Verification: ${f.verificationStatus}` }),
          new Paragraph({ text: `Explanation: ${f.explanation}` }),
          new Paragraph({ text: `Quote: "${f.sourceQuote}"` }),
          new Paragraph({ text: `Recommendation: ${f.recommendation}` })
        );
      }
    }

    if (Array.isArray(payload.humanReviewDecisions) && payload.humanReviewDecisions.length > 0) {
      children.push(new Paragraph({ text: 'Human Review Decisions', heading: HeadingLevel.HEADING_2 }));
      for (const r of payload.humanReviewDecisions) {
        children.push(
          new Paragraph({
            text: `${r.findingId}: ${r.decision} (${r.previousSeverity} -> ${r.newSeverity}) by ${r.reviewerName} — ${r.justification}`,
          })
        );
      }
    }

    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: payload.legalDisclaimer || 'AI agreement does not guarantee legal correctness.',
            italics: true,
          }),
        ],
      })
    );

    const docx = new DocxDocument({
      sections: [{ properties: {}, children }],
    });
    return Packer.toBuffer(docx);
  }
}

export const generateReport = ReportGenerator.generateReport;

