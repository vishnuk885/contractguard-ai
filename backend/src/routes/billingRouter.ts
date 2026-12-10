import express, { Request } from 'express';
import { z } from 'zod';
import { getPlanDefinition, listAllPlans } from '../../../shared/billing.ts';
import { SubscriptionPlanCode, SubscriptionRecord } from '../../../shared/types.ts';
import { db } from '../db/store.ts';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../security/authMiddleware.ts';
import { getUserEntitlements } from '../services/entitlementService.ts';
import {
  BillingError,
  cancelUserSubscription,
  createRazorpayOrder,
  downgradeUserToFreePlan,
  getRazorpayPublicConfig,
  processRazorpayWebhook,
  renderInvoiceReceiptHtml,
  verifyPaymentAndActivateSubscription,
} from '../services/razorpayBillingService.ts';

export const billingRouter = express.Router();

// Unauthenticated Razorpay Webhook — verified strictly via rawBody HMAC-SHA256 + eventKey idempotency
billingRouter.post('/billing/webhook', async (req: Request, res) => {
  const signature = String(req.headers['x-razorpay-signature'] || '');
  const rawBody =
    (req as Request & { rawBody?: Buffer }).rawBody ||
    Buffer.from(JSON.stringify(req.body || {}), 'utf8');

  try {
    const result = await processRazorpayWebhook({ rawBody, signature });
    return res.status(200).json({
      ok: true,
      duplicate: result.duplicate,
      eventId: result.event.id,
      status: result.event.status,
    });
  } catch (err) {
    if (err instanceof BillingError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook processing error' });
  }
});

billingRouter.get('/billing/plans', requireAuth, async (_req, res) => {
  res.json({
    currency: 'INR',
    plans: listAllPlans(),
    razorpay: getRazorpayPublicConfig(),
  });
});

billingRouter.get('/billing/status', requireAuth, async (req: AuthenticatedRequest, res) => {
  const [entitlements, subscriptions, payments, invoices] = await Promise.all([
    getUserEntitlements(req.user!),
    db.findAll('subscriptions', (s) => s.userId === req.user!.id),
    db.findAll('payments', (p) => p.userId === req.user!.id),
    db.findAll('invoices', (i) => i.userId === req.user!.id),
  ]);

  const sortedSubs = [...subscriptions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sortedPayments = [...payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sortedInvoices = [...invoices].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

  const rawSub = sortedSubs.find((s) => s.status !== 'PENDING_PAYMENT') || sortedSubs[0] || null;
  const freePlan = getPlanDefinition('FREE');
  const activePlan = getPlanDefinition(rawSub?.planCode || entitlements.planCode || 'FREE');

  const normalizedSubscription: SubscriptionRecord = rawSub
    ? {
        ...rawSub,
        planId: rawSub.planId || rawSub.planCode,
        planName: rawSub.planName || activePlan.name,
        billingInterval: rawSub.billingInterval || activePlan.billingInterval,
        amount: typeof rawSub.amount === 'number' ? rawSub.amount : rawSub.amountInr ?? activePlan.priceInr,
        amountInr: rawSub.amountInr ?? activePlan.priceInr,
        amountPaise: rawSub.amountPaise ?? activePlan.pricePaise,
        nextBillingDate: rawSub.nextBillingDate ?? rawSub.currentPeriodEnd ?? null,
        usageLimits: rawSub.usageLimits || entitlements.limits,
      }
    : {
        id: `sub-free-${req.user!.id}`,
        userId: req.user!.id,
        organizationId: req.user!.organizationId || 'org-default',
        planCode: 'FREE',
        planId: 'FREE',
        planName: freePlan.name,
        billingInterval: 'free',
        status: entitlements.status || 'ACTIVE',
        billingProvider: 'INTERNAL',
        razorpayOrderId: null,
        razorpayPaymentId: null,
        razorpaySubscriptionId: null,
        currency: 'INR',
        amount: 0,
        amountInr: 0,
        amountPaise: 0,
        currentPeriodStart: req.user!.createdAt,
        currentPeriodEnd: null,
        nextBillingDate: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        expiredAt: null,
        usageLimits: entitlements.limits,
        createdAt: req.user!.createdAt,
        updatedAt: req.user!.updatedAt,
      };

  res.json({
    entitlements,
    subscription: normalizedSubscription,
    payments: sortedPayments,
    invoices: sortedInvoices,
    razorpay: getRazorpayPublicConfig(),
  });
});

billingRouter.post('/billing/create-order', requireAuth, requirePermission('billing:manage'), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    planCode: z.enum(['MONTHLY', 'YEARLY']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      errorCode: 'VALIDATION_FAILED',
      error: 'Select MONTHLY (₹1,499/mo) or YEARLY (₹14,390/yr).',
    });
  }

  try {
    const result = await createRazorpayOrder({
      user: req.user!,
      planCode: parsed.data.planCode as SubscriptionPlanCode,
    });
    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof BillingError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Order creation failed' });
  }
});

billingRouter.post('/billing/verify-payment', requireAuth, requirePermission('billing:manage'), async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    razorpay_order_id: z.string().min(4),
    razorpay_payment_id: z.string().min(4),
    razorpay_signature: z.string().min(8),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      errorCode: 'VALIDATION_FAILED',
      error: 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.',
    });
  }

  try {
    const result = await verifyPaymentAndActivateSubscription({
      user: req.user!,
      razorpayOrderId: parsed.data.razorpay_order_id,
      razorpayPaymentId: parsed.data.razorpay_payment_id,
      razorpaySignature: parsed.data.razorpay_signature,
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof BillingError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Payment verification failed' });
  }
});

billingRouter.post('/billing/cancel', requireAuth, requirePermission('billing:manage'), async (req: AuthenticatedRequest, res) => {
  const immediate = req.body?.immediate === true;
  try {
    const result = await cancelUserSubscription({ user: req.user!, immediate });
    return res.json(result);
  } catch (err) {
    if (err instanceof BillingError) {
      return res.status(err.statusCode).json({ errorCode: err.errorCode, error: err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Cancellation failed' });
  }
});

billingRouter.post('/billing/downgrade-free', requireAuth, requirePermission('billing:manage'), async (req: AuthenticatedRequest, res) => {
  const result = await downgradeUserToFreePlan(req.user!);
  return res.json(result);
});

billingRouter.get('/billing/invoices', requireAuth, async (req: AuthenticatedRequest, res) => {
  const invoices = (await db.findAll('invoices', (i) => i.userId === req.user!.id)).sort((a, b) =>
    b.issuedAt.localeCompare(a.issuedAt)
  );
  res.json({ invoices });
});

billingRouter.get('/billing/invoices/:id/download', requireAuth, async (req: AuthenticatedRequest, res) => {
  const invoice = await db.findById('invoices', req.params.id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (invoice.userId !== req.user!.id) return res.status(403).json({ error: 'Access denied' });

  const format = String(req.query.format || 'html').toLowerCase();
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.json"`);
    return res.send(JSON.stringify(invoice, null, 2));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.html"`);
  return res.send(renderInvoiceReceiptHtml(invoice));
});
