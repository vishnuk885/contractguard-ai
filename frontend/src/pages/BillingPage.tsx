import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  CreditCard,
  Download,
  Receipt,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { listAllPlans } from '../../../shared/billing.ts';
import { hasPermission } from '../../../shared/rbac.ts';
import {
  InvoiceRecord,
  PaymentRecord,
  PlanDefinition,
  SubscriptionPlanCode,
  SubscriptionRecord,
  UserEntitlements,
} from '../../../shared/types.ts';
import { ConfirmDialog, PageHeader, useToast } from '../components/UIPrimitives.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { formatDate, formatNumber, translateApiError } from '../i18n/formatters.ts';
import { apiRequest, downloadAuthenticatedFile } from '../services/api.ts';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector('script[data-razorpay-checkout="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.dataset.razorpayCheckout = 'true';
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function BillingPage() {
  const { t, i18n } = useTranslation();
  const { user, refreshUser } = useAuth();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [processingPlan, setProcessingPlan] = useState<SubscriptionPlanCode | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [downgradeConfirmOpen, setDowngradeConfirmOpen] = useState(false);

  const { data: statusData, isLoading } = useQuery({
    queryKey: ['billing-status'],
    queryFn: () =>
      apiRequest<{
        entitlements: UserEntitlements;
        subscription: SubscriptionRecord | null;
        payments: PaymentRecord[];
        invoices: InvoiceRecord[];
        razorpay: { configured: boolean; keyId: string | null; webhookConfigured: boolean; currency: 'INR' };
      }>('/billing/status'),
  });

  const { data: plansData } = useQuery({
    queryKey: ['billing-plans'],
    queryFn: () =>
      apiRequest<{
        currency: 'INR';
        plans: PlanDefinition[];
        razorpay: { configured: boolean; keyId: string | null };
      }>('/billing/plans'),
  });

  const plans = plansData?.plans || listAllPlans();
  const entitlements = statusData?.entitlements;
  const subscription = statusData?.subscription;
  const invoices = statusData?.invoices || [];
  const razorpayConfigured = statusData?.razorpay?.configured ?? plansData?.razorpay?.configured ?? false;
  const canManageBilling = hasPermission(user?.role, 'billing:manage');

  const handleSubscribe = async (planCode: 'MONTHLY' | 'YEARLY') => {
    if (!canManageBilling) {
      pushToast('error', t('errors.PERMISSION_DENIED'));
      return;
    }
    setProcessingPlan(planCode);
    try {
      const orderRes = await apiRequest<{
        order?: { id?: string; amount?: number; currency?: 'INR'; receipt?: string };
        keyId?: string;
        plan?: PlanDefinition;
      }>('/billing/create-order', {
        method: 'POST',
        body: JSON.stringify({ planCode }),
      });

      const orderAmount = Number(orderRes?.order?.amount ?? 0);
      if (!orderRes?.order?.id || !Number.isFinite(orderAmount) || orderAmount <= 0 || !orderRes?.keyId) {
        pushToast('error', t('billing.orderFailed'));
        setProcessingPlan(null);
        return;
      }

      const sdkLoaded = await loadRazorpayCheckoutScript();
      if (!sdkLoaded || !window.Razorpay) {
        pushToast('error', t('billing.checkoutSdkError'));
        setProcessingPlan(null);
        return;
      }

      const planName = orderRes.plan?.name || planCode;
      const planPrice = orderRes.plan?.priceInr ?? Math.round(orderAmount / 100);

      const rzp = new window.Razorpay({
        key: orderRes.keyId,
        amount: orderAmount,
        currency: 'INR',
        name: 'ContractGuardAI',
        description: `${planName} (${formatInr(planPrice)})`,
        order_id: orderRes.order.id,
        prefill: {
          name: user?.name || '',
          email: user?.email || '',
        },
        theme: {
          color: '#C2A15F',
        },
        modal: {
          ondismiss: () => {
            setProcessingPlan(null);
          },
        },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await apiRequest('/billing/verify-payment', {
              method: 'POST',
              body: JSON.stringify(resp),
            });
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['billing-status'] }),
              refreshUser(),
            ]);
            pushToast('success', t('billing.paymentVerifiedSuccess'));
          } catch (verifyErr) {
            pushToast(
              'error',
              translateApiError(verifyErr, t, 'billing.paymentVerificationFailed')
            );
          } finally {
            setProcessingPlan(null);
          }
        },
      });

      rzp.open();
    } catch (err) {
      pushToast('error', translateApiError(err, t, 'billing.orderFailed'));
      setProcessingPlan(null);
    }
  };

  const handleCancelSubscription = async () => {
    try {
      await apiRequest('/billing/cancel', {
        method: 'POST',
        body: JSON.stringify({ immediate: false }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['billing-status'] }),
        refreshUser(),
      ]);
      pushToast('info', t('billing.cancelledNotice'));
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('billing.cancelFailed'));
    } finally {
      setCancelConfirmOpen(false);
    }
  };

  const handleDowngradeFree = async () => {
    try {
      await apiRequest('/billing/downgrade-free', { method: 'POST' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['billing-status'] }),
        refreshUser(),
      ]);
      pushToast('info', t('billing.downgradedNotice'));
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('billing.cancelFailed'));
    } finally {
      setDowngradeConfirmOpen(false);
    }
  };

  const quotaRows = entitlements
    ? [
        {
          label: t('billing.quotaDocuments'),
          used: entitlements.usage.documentsThisMonth,
          limit: entitlements.limits.maxDocumentsPerMonth,
        },
        {
          label: t('billing.quotaAnalyses'),
          used: entitlements.usage.analysesThisMonth,
          limit: entitlements.limits.maxAnalysesPerMonth,
        },
        {
          label: t('billing.quotaAssistant'),
          used: entitlements.usage.assistantMessagesThisMonth,
          limit: entitlements.limits.maxAssistantMessagesPerMonth,
        },
      ]
    : [];

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader title={t('billing.title')} subtitle={t('billing.subtitle')} />

      {!isLoading && !razorpayConfigured && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-md)]/40 bg-[var(--cg-mdb)] px-4 py-3 flex items-start gap-3 text-xs text-[var(--cg-md)]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">{t('billing.gatewayNotConfiguredTitle')}</div>
            <p className="mt-0.5 opacity-90">{t('billing.gatewayNotConfiguredDesc')}</p>
          </div>
        </div>
      )}

      {/* Current Subscription & Usage Quotas */}
      {entitlements && (
        <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--cg-mu)]">
                {t('billing.currentPlanLabel')}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-display font-bold text-[var(--cg-fg)]">
                  {entitlements.planName}
                </h2>
                <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md border border-[var(--cg-bd)] bg-[var(--cg-doc)] text-[var(--cg-lo)]">
                  {entitlements.status}
                </span>
              </div>
              <p className="text-xs text-[var(--cg-mu)]">
                {entitlements.currentPeriodEnd
                  ? entitlements.cancelAtPeriodEnd
                    ? t('billing.endsOnDate', { date: formatDate(entitlements.currentPeriodEnd, i18n.language) })
                    : t('billing.renewsOnDate', { date: formatDate(entitlements.currentPeriodEnd, i18n.language) })
                  : t('billing.freeForeverNote')}
              </p>
            </div>

            {entitlements.isPaid && canManageBilling && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!entitlements.cancelAtPeriodEnd && (
                  <button
                    type="button"
                    onClick={() => setCancelConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)] whitespace-nowrap shrink-0"
                  >
                    <XCircle className="w-3.5 h-3.5 text-[var(--cg-md)]" />
                    <span>{t('billing.cancelAtPeriodEnd')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDowngradeConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--cg-hi)]/35 text-[var(--cg-hi)] hover:bg-[var(--cg-hi)]/10 whitespace-nowrap shrink-0"
                >
                  <span>{t('billing.switchToFree')}</span>
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {quotaRows.map((row) => {
              const pct = Math.min(100, Math.round((row.used / Math.max(1, row.limit)) * 100));
              return (
                <div
                  key={row.label}
                  className="p-3.5 rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)] space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--cg-mu)]">{row.label}</span>
                    <span className="font-mono font-semibold text-[var(--cg-fg)] tabular-nums">
                      {formatNumber(row.used, i18n.language)} / {formatNumber(row.limit, i18n.language)}
                    </span>
                  </div>
                  <div className="h-2 rounded-[4px] bg-[var(--cg-bd)] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        pct >= 90 ? 'bg-[var(--cg-hi)]' : pct >= 70 ? 'bg-[var(--cg-md)]' : 'bg-[var(--cg-lo)]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="text-[11px] font-mono text-[var(--cg-mu)]">
            {t('billing.maxFileSizeLine', { mb: entitlements.limits.maxFileSizeMb })} ·{' '}
            {t('billing.dataPreservedGuarantee')}
          </div>
        </div>
      )}

      {/* INR Plan Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {plans.map((plan) => {
          const isCurrent = entitlements?.planCode === plan.code;
          const isYearly = plan.code === 'YEARLY';
          return (
            <div
              key={plan.code}
              className={`rounded-[var(--cg-radius)] border p-6 flex flex-col justify-between gap-5 shadow-xs ${
 isYearly
 ? 'border-[var(--cg-ac)] bg-[var(--cg-bg2)]'
 : 'border-[var(--cg-bd)] bg-[var(--cg-bg2)]'
 }`}
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-display font-bold text-[var(--cg-fg)]">
                      {plan.name}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--cg-mu)] leading-relaxed">
                      {plan.tagline}
                    </p>
                  </div>
                  {isYearly && (
                    <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-md bg-[var(--cg-lob)] text-[var(--cg-lo)] whitespace-nowrap shrink-0">
                      {t('billing.savePercentBadge', { pct: plan.savingsPercent })}
                    </span>
                  )}
                </div>

                <div className="pt-1 border-t border-[var(--cg-bd)]">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-display font-bold text-[var(--cg-fg)] tabular-nums">
                      {formatInr(plan.priceInr)}
                    </span>
                    <span className="text-xs text-[var(--cg-mu)]">
                      {plan.billingInterval === 'free'
                        ? t('billing.intervalFree')
                        : plan.billingInterval === 'month'
                          ? t('billing.intervalMonth')
                          : t('billing.intervalYear')}
                    </span>
                  </div>
                  {isYearly && (
                    <div className="mt-1 text-[11px] font-mono text-[var(--cg-lo)] tabular-nums">
                      {t('billing.yearlyEffectiveNote', {
                        monthly: formatInr(plan.effectiveMonthlyInr),
                        saved: formatInr(plan.savingsAmountInr),
                      })}
                    </div>
                  )}
                </div>

                <ul className="space-y-2 text-xs text-[var(--cg-fg)]">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-[var(--cg-lo)] shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                {plan.code === 'FREE' ? (
                  isCurrent ? (
                    <div className="w-full py-2.5 text-center text-xs font-semibold rounded-lg border border-[var(--cg-bd)] bg-[var(--cg-doc)] text-[var(--cg-mu)]">
                      {t('billing.activePlanBtn')}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!canManageBilling}
                      onClick={() => setDowngradeConfirmOpen(true)}
                      className="w-full py-2.5 text-xs font-semibold rounded-lg border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] disabled:opacity-50 text-[var(--cg-fg)]"
                    >
                      {t('billing.switchToFree')}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    disabled={isCurrent || processingPlan !== null || !canManageBilling}
                    onClick={() => handleSubscribe(plan.code as 'MONTHLY' | 'YEARLY')}
                    className={`w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg transition-all whitespace-nowrap ${
 isCurrent
 ? 'border border-[var(--cg-lo)]/40 bg-[var(--cg-lob)] text-[var(--cg-lo)] cursor-default'
 : 'bg-[var(--cg-ac)] text-[var(--cg-acfg)] hover:brightness-105 disabled:opacity-50 hover:brightness-105 disabled:opacity-50'
 }`}
                  >
                    <CreditCard className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isCurrent
                        ? t('billing.activePlanBtn')
                        : processingPlan === plan.code
                          ? t('billing.openingCheckout')
                          : t('billing.payWithRazorpay', { amount: formatInr(plan.priceInr) })}
                    </span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Invoices & Payment History */}
      <div className="rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] p-6 space-y-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[var(--cg-ac)]" />
            <h2 className="text-sm font-display font-bold text-[var(--cg-fg)]">
              {t('billing.invoicesTitle')}
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--cg-mu)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--cg-lo)]" />
            <span>{t('billing.razorpayVerifiedLabel')}</span>
          </span>
        </div>

        {invoices.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--cg-mu)] space-y-1">
            <Sparkles className="w-5 h-5 mx-auto text-[var(--cg-mu)]/60" />
            <p>{t('billing.noInvoices')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--cg-bd)] text-start text-[var(--cg-mu)]">
                  <th className="py-2 pe-4 font-semibold text-start">{t('billing.invoiceNumberCol')}</th>
                  <th className="py-2 pe-4 font-semibold text-start">{t('billing.planCol')}</th>
                  <th className="py-2 pe-4 font-semibold text-start">{t('billing.dateCol')}</th>
                  <th className="py-2 pe-4 font-semibold text-end">{t('billing.amountCol')}</th>
                  <th className="py-2 font-semibold text-end">{t('billing.receiptCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cg-bd)]">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pe-4 font-mono font-semibold text-[var(--cg-fg)]">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-2.5 pe-4">{inv.planCode}</td>
                    <td className="py-2.5 pe-4 text-[var(--cg-mu)]">
                      {formatDate(inv.issuedAt, i18n.language)}
                    </td>
                    <td className="py-2.5 pe-4 text-end font-mono font-semibold tabular-nums">
                      {formatInr(inv.totalInr)}
                    </td>
                    <td className="py-2.5 text-end">
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthenticatedFile(
                            `/billing/invoices/${inv.id}/download`,
                            `${inv.invoiceNumber}.html`
                          ).catch((err) =>
                            pushToast('error', err instanceof Error ? err.message : t('billing.downloadFailed'))
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--cg-bd)] hover:bg-[var(--cg-bg)] whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3 h-3" />
                        <span>{t('billing.downloadInvoice')}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {subscription && subscription.status === 'PENDING_PAYMENT' && (
        <div className="text-[11px] font-mono text-[var(--cg-mu)]">
          {t('billing.pendingOrderNote', { orderId: subscription.razorpayOrderId || subscription.id })}
        </div>
      )}

      <ConfirmDialog
        open={cancelConfirmOpen}
        title={t('billing.cancelConfirmTitle')}
        description={t('billing.cancelConfirmDesc')}
        confirmLabel={t('billing.cancelAtPeriodEnd')}
        onConfirm={handleCancelSubscription}
        onCancel={() => setCancelConfirmOpen(false)}
      />

      <ConfirmDialog
        open={downgradeConfirmOpen}
        title={t('billing.downgradeConfirmTitle')}
        description={t('billing.downgradeConfirmDesc')}
        confirmLabel={t('billing.switchToFree')}
        destructive
        onConfirm={handleDowngradeFree}
        onCancel={() => setDowngradeConfirmOpen(false)}
      />
    </div>
  );
}
