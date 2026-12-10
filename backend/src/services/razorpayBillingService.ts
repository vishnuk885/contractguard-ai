import crypto from 'crypto';
import { getPlanDefinition } from '../../../shared/billing.ts';
import {
  InvoiceRecord,
  PaymentRecord,
  SubscriptionPlanCode,
  SubscriptionRecord,
  UserDTO,
  WebhookEventRecord,
} from '../../../shared/types.ts';
import { db } from '../db/store.ts';
import { recordAuditLog } from './auditService.ts';
import { getUserEntitlements } from './entitlementService.ts';

export class BillingError extends Error {
  statusCode: number;
  errorCode: string;

  constructor(statusCode: number, errorCode: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export function isRazorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

export function getPaymentMode(): 'test' | 'live' {
  return String(process.env.PAYMENT_MODE || 'test').trim().toLowerCase() === 'live' ? 'live' : 'test';
}

export function getRazorpayPublicConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || null;
  const paymentMode = getPaymentMode();
  return {
    configured: isRazorpayConfigured(),
    keyId,
    paymentMode,
    keyModeMismatch: Boolean(
      keyId &&
        ((paymentMode === 'test' && keyId.startsWith('rzp_live_')) ||
          (paymentMode === 'live' && keyId.startsWith('rzp_test_')))
    ),
    webhookConfigured: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET?.trim()),
    currency: 'INR' as const,
  };
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex.trim().toLowerCase(), 'utf8');
    const b = Buffer.from(bHex.trim().toLowerCase(), 'utf8');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}): boolean {
  const keySecret = (params.secret ?? process.env.RAZORPAY_KEY_SECRET ?? '').trim();
  if (!keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  return timingSafeHexEqual(expected, params.signature);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer | string;
  signature: string;
  webhookSecret?: string;
}): boolean {
  const secret = (params.webhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
  if (!secret || !params.signature) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody)
    .digest('hex');
  return timingSafeHexEqual(expected, params.signature);
}

function computePeriodEndIso(planCode: SubscriptionPlanCode, startIso: string): string | null {
  if (planCode === 'FREE') return null;
  const start = new Date(startIso);
  const days = planCode === 'YEARLY' ? 365 : 30;
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

function generateInvoiceNumber(): string {
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `CG-INV-${ym}-${rand}`;
}

export async function createRazorpayOrder(params: {
  user: UserDTO;
  planCode: SubscriptionPlanCode;
}): Promise<{
  order: { id: string; amount: number; currency: 'INR'; receipt: string };
  keyId: string;
  plan: ReturnType<typeof getPlanDefinition>;
  subscription: SubscriptionRecord;
  payment: PaymentRecord;
}> {
  if (params.planCode !== 'MONTHLY' && params.planCode !== 'YEARLY') {
    throw new BillingError(400, 'INVALID_PLAN_CODE', 'Select MONTHLY or YEARLY to create a Razorpay payment order.');
  }

  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!keyId || !keySecret) {
    throw new BillingError(
      503,
      'BILLING_NOT_CONFIGURED',
      'Razorpay API credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.'
    );
  }

  const paymentMode = getPaymentMode();
  if (
    (paymentMode === 'test' && keyId.startsWith('rzp_live_')) ||
    (paymentMode === 'live' && keyId.startsWith('rzp_test_'))
  ) {
    throw new BillingError(
      503,
      'PAYMENT_MODE_MISMATCH',
      `Razorpay API key (${keyId.slice(0, 9)}...) does not match configured PAYMENT_MODE=${paymentMode}.`
    );
  }

  const plan = getPlanDefinition(params.planCode);
  const receipt = `cg_${params.user.id.slice(0, 8)}_${Date.now()}`;
  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: plan.pricePaise,
      currency: 'INR',
      receipt,
      notes: {
        userId: params.user.id,
        email: params.user.email,
        planCode: plan.code,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => 'Razorpay order creation failed');
    throw new BillingError(
      502,
      'RAZORPAY_ORDER_FAILED',
      `Razorpay order creation failed (${response.status}): ${errText.slice(0, 220)}`
    );
  }

  const rzpOrder = (await response.json()) as Partial<{
    id: string;
    amount: number;
    currency: string;
    receipt: string;
  }> | null;

  if (!rzpOrder || typeof rzpOrder.id !== 'string' || !rzpOrder.id.trim()) {
    throw new BillingError(
      502,
      'RAZORPAY_INVALID_ORDER',
      'Razorpay returned an incomplete order payload without an order identifier.'
    );
  }

  const verifiedOrderAmount =
    typeof rzpOrder.amount === 'number' && Number.isFinite(rzpOrder.amount) && rzpOrder.amount > 0
      ? rzpOrder.amount
      : plan.pricePaise;

  const nowIso = new Date().toISOString();
  const subscription = await db.insert('subscriptions', {
    userId: params.user.id,
    organizationId: params.user.organizationId || 'org-default',
    planCode: plan.code,
    planId: plan.code,
    planName: plan.name,
    billingInterval: plan.billingInterval,
    status: 'PENDING_PAYMENT',
    billingProvider: 'RAZORPAY',
    razorpayOrderId: rzpOrder.id,
    razorpayPaymentId: null,
    razorpaySubscriptionId: null,
    currency: 'INR',
    amount: plan.priceInr,
    amountInr: plan.priceInr,
    amountPaise: plan.pricePaise,
    currentPeriodStart: nowIso,
    currentPeriodEnd: computePeriodEndIso(plan.code, nowIso),
    nextBillingDate: computePeriodEndIso(plan.code, nowIso),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expiredAt: null,
    usageLimits: plan.limits,
  });

  const payment = await db.insert('payments', {
    userId: params.user.id,
    subscriptionId: subscription.id,
    planCode: plan.code,
    billingProvider: 'RAZORPAY',
    razorpayOrderId: rzpOrder.id,
    razorpayPaymentId: null,
    razorpaySignatureVerified: false,
    currency: 'INR',
    amountInr: plan.priceInr,
    amountPaise: plan.pricePaise,
    status: 'CREATED',
    failureReason: null,
    invoiceId: null,
    paidAt: null,
  });

  await recordAuditLog({
    actor: params.user,
    action: 'BILLING_ORDER_CREATED',
    resourceType: 'Payment',
    resourceId: payment.id,
    status: 'SUCCESS',
    details: `Created Razorpay order ${rzpOrder.id} for ${plan.code} (₹${plan.priceInr})`,
  });

  return {
    order: {
      id: rzpOrder.id,
      amount: verifiedOrderAmount,
      currency: 'INR',
      receipt: rzpOrder.receipt || receipt,
    },
    keyId,
    plan,
    subscription,
    payment,
  };
}

async function activatePaidSubscriptionInternal(params: {
  payment: PaymentRecord;
  razorpayPaymentId: string;
  userId: string;
  actor?: UserDTO | null;
}): Promise<{
  subscription: SubscriptionRecord;
  payment: PaymentRecord;
  invoice: InvoiceRecord;
}> {
  const existingSub = await db.findById('subscriptions', params.payment.subscriptionId);
  if (!existingSub) {
    throw new BillingError(404, 'SUBSCRIPTION_NOT_FOUND', 'Associated subscription record not found.');
  }

  // Idempotent return if this payment was already captured and invoiced
  if (params.payment.status === 'CAPTURED' && params.payment.invoiceId) {
    const existingInvoice = await db.findById('invoices', params.payment.invoiceId);
    if (existingInvoice) {
      return {
        subscription: existingSub,
        payment: params.payment,
        invoice: existingInvoice,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const periodEnd = computePeriodEndIso(existingSub.planCode, nowIso);

  // Cancel any older active paid subscriptions for this user without deleting data
  const olderActive = await db.findAll(
    'subscriptions',
    (s) => s.userId === params.userId && s.id !== existingSub.id && s.status === 'ACTIVE'
  );
  for (const oldSub of olderActive) {
    await db.updateById('subscriptions', oldSub.id, {
      status: 'CANCELLED',
      cancelledAt: nowIso,
      cancelAtPeriodEnd: false,
    });
  }

  const updatedSub = (await db.updateById('subscriptions', existingSub.id, {
    status: 'ACTIVE',
    razorpayPaymentId: params.razorpayPaymentId,
    currentPeriodStart: nowIso,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expiredAt: null,
  }))!;

  const user = await db.findById('users', params.userId);
  const plan = getPlanDefinition(existingSub.planCode);
  const subtotalInr = Number((plan.priceInr / 1.18).toFixed(2));
  const taxInr = Number((plan.priceInr - subtotalInr).toFixed(2));

  const invoice = await db.insert('invoices', {
    invoiceNumber: generateInvoiceNumber(),
    userId: params.userId,
    subscriptionId: updatedSub.id,
    paymentId: params.payment.id,
    planCode: existingSub.planCode,
    currency: 'INR',
    subtotalInr,
    taxInr,
    totalInr: plan.priceInr,
    status: 'PAID',
    issuedAt: nowIso,
    periodStart: nowIso,
    periodEnd,
    billingName: user?.name || 'ContractGuard Customer',
    billingEmail: user?.email || '',
  });

  const updatedPayment = (await db.updateById('payments', params.payment.id, {
    status: 'CAPTURED',
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignatureVerified: true,
    invoiceId: invoice.id,
    paidAt: nowIso,
    failureReason: null,
  }))!;

  await db.updateById('users', params.userId, {
    subscriptionPlan: existingSub.planCode,
    subscriptionStatus: 'ACTIVE',
  });

  await recordAuditLog({
    actor: params.actor ?? null,
    action: 'SUBSCRIPTION_ACTIVATED',
    resourceType: 'Subscription',
    resourceId: updatedSub.id,
    status: 'SUCCESS',
    details: `Activated ${existingSub.planCode} (₹${plan.priceInr}) via Razorpay payment ${params.razorpayPaymentId}`,
  });

  return {
    subscription: updatedSub,
    payment: updatedPayment,
    invoice,
  };
}

export async function verifyPaymentAndActivateSubscription(params: {
  user: UserDTO;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}) {
  if (!process.env.RAZORPAY_KEY_SECRET?.trim()) {
    throw new BillingError(
      503,
      'BILLING_NOT_CONFIGURED',
      'Razorpay key secret is not configured on the server.'
    );
  }

  const payment = await db.findOne('payments', (p) => p.razorpayOrderId === params.razorpayOrderId);
  if (!payment) {
    throw new BillingError(404, 'PAYMENT_ORDER_NOT_FOUND', 'Payment order not found.');
  }
  if (payment.userId !== params.user.id) {
    throw new BillingError(403, 'ACCESS_DENIED', 'Payment order belongs to a different user.');
  }

  const valid = verifyRazorpayPaymentSignature({
    orderId: params.razorpayOrderId,
    paymentId: params.razorpayPaymentId,
    signature: params.razorpaySignature,
  });

  if (!valid) {
    await db.updateById('payments', payment.id, {
      status: 'FAILED',
      razorpayPaymentId: params.razorpayPaymentId,
      razorpaySignatureVerified: false,
      failureReason: 'Invalid Razorpay HMAC-SHA256 payment signature',
    });
    await recordAuditLog({
      actor: params.user,
      action: 'PAYMENT_VERIFICATION_FAILED',
      resourceType: 'Payment',
      resourceId: payment.id,
      status: 'DENIED',
      details: `Rejected invalid signature for order ${params.razorpayOrderId}`,
    });
    throw new BillingError(400, 'INVALID_PAYMENT_SIGNATURE', 'Razorpay payment signature verification failed.');
  }

  const activated = await activatePaidSubscriptionInternal({
    payment,
    razorpayPaymentId: params.razorpayPaymentId,
    userId: params.user.id,
    actor: params.user,
  });

  const entitlements = await getUserEntitlements({
    id: params.user.id,
    subscriptionPlan: activated.subscription.planCode,
    subscriptionStatus: 'ACTIVE',
  });

  return { ...activated, entitlements };
}

export async function processRazorpayWebhook(params: {
  rawBody: Buffer | string;
  signature: string;
}): Promise<{ duplicate: boolean; event: WebhookEventRecord }> {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
    throw new BillingError(
      503,
      'WEBHOOK_NOT_CONFIGURED',
      'RAZORPAY_WEBHOOK_SECRET is not configured on the server.'
    );
  }

  const valid = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signature: params.signature,
  });

  if (!valid) {
    throw new BillingError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Razorpay webhook signature.');
  }

  let payload: any;
  try {
    const rawStr = Buffer.isBuffer(params.rawBody) ? params.rawBody.toString('utf8') : params.rawBody;
    payload = JSON.parse(rawStr);
  } catch {
    throw new BillingError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Malformed Razorpay webhook JSON payload.');
  }

  const eventType = String(payload?.event || 'unknown');
  const paymentEntity = payload?.payload?.payment?.entity;
  const orderEntity = payload?.payload?.order?.entity;
  const subEntity = payload?.payload?.subscription?.entity;

  const entityId =
    paymentEntity?.id ||
    orderEntity?.id ||
    subEntity?.id ||
    crypto.createHash('sha256').update(params.rawBody).digest('hex').slice(0, 16);

  const eventKey = `${eventType}:${entityId}`;
  const existingEvent = await db.findOne('webhookEvents', (e) => e.eventKey === eventKey && e.processed);
  if (existingEvent) {
    return { duplicate: true, event: existingEvent };
  }

  let status: WebhookEventRecord['status'] = 'IGNORED';
  let summary = `Received ${eventType}`;

  try {
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      const paymentId = paymentEntity?.id || `wh_pay_${entityId}`;
      if (orderId) {
        const payment = await db.findOne('payments', (p) => p.razorpayOrderId === orderId);
        if (payment) {
          await activatePaidSubscriptionInternal({
            payment,
            razorpayPaymentId: paymentId,
            userId: payment.userId,
          });
          status = 'PROCESSED';
          summary = `Activated subscription for order ${orderId} via ${eventType}`;
        }
      }
    } else if (eventType === 'payment.failed') {
      const orderId = paymentEntity?.order_id || orderEntity?.id;
      if (orderId) {
        const payment = await db.findOne('payments', (p) => p.razorpayOrderId === orderId);
        if (payment && payment.status !== 'CAPTURED') {
          await db.updateById('payments', payment.id, {
            status: 'FAILED',
            razorpayPaymentId: paymentEntity?.id || null,
            failureReason: paymentEntity?.error_description || 'Payment failed at gateway',
          });
          await db.updateById('subscriptions', payment.subscriptionId, {
            status: 'PAST_DUE',
          });
          status = 'PROCESSED';
          summary = `Marked payment failed for order ${orderId}`;
        }
      }
    } else if (eventType === 'subscription.cancelled' || eventType === 'subscription.halted') {
      const rzpSubId = subEntity?.id;
      if (rzpSubId) {
        const sub = await db.findOne('subscriptions', (s) => s.razorpaySubscriptionId === rzpSubId);
        if (sub) {
          const nextStatus = eventType === 'subscription.cancelled' ? 'CANCELLED' : 'EXPIRED';
          await db.updateById('subscriptions', sub.id, {
            status: nextStatus,
            cancelledAt: new Date().toISOString(),
          });
          await db.updateById('users', sub.userId, {
            subscriptionPlan: nextStatus === 'EXPIRED' ? 'FREE' : sub.planCode,
            subscriptionStatus: nextStatus,
          });
          status = 'PROCESSED';
          summary = `Updated subscription ${sub.id} to ${nextStatus}`;
        }
      }
    }
  } catch (err) {
    status = 'FAILED';
    summary = err instanceof Error ? err.message : 'Webhook processing error';
  }

  const event = await db.insert('webhookEvents', {
    provider: 'RAZORPAY',
    eventKey,
    eventType,
    signatureVerified: true,
    processed: true,
    status,
    payloadSummary: summary,
    processedAt: new Date().toISOString(),
  });

  return { duplicate: false, event };
}

export async function cancelUserSubscription(params: {
  user: UserDTO;
  immediate?: boolean;
}) {
  const subs = (await db.findAll('subscriptions', (s) => s.userId === params.user.id)).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const current = subs.find(
    (s) => s.planCode !== 'FREE' && (s.status === 'ACTIVE' || s.status === 'CANCELLED')
  );
  if (!current) {
    throw new BillingError(404, 'NO_ACTIVE_PAID_SUBSCRIPTION', 'No active paid subscription to cancel.');
  }

  const nowIso = new Date().toISOString();
  const updated = await db.updateById('subscriptions', current.id, {
    status: 'CANCELLED',
    cancelledAt: current.cancelledAt || nowIso,
    cancelAtPeriodEnd: !params.immediate,
    currentPeriodEnd: params.immediate ? nowIso : current.currentPeriodEnd,
  });

  await db.updateById('users', params.user.id, {
    subscriptionPlan: params.immediate ? 'FREE' : current.planCode,
    subscriptionStatus: 'CANCELLED',
  });

  await recordAuditLog({
    actor: params.user,
    action: 'SUBSCRIPTION_CANCELLED',
    resourceType: 'Subscription',
    resourceId: current.id,
    status: 'SUCCESS',
    details: params.immediate
      ? `Immediately cancelled ${current.planCode}; user documents preserved.`
      : `Scheduled cancellation at period end (${current.currentPeriodEnd}); user documents preserved.`,
  });

  const entitlements = await getUserEntitlements({
    id: params.user.id,
    subscriptionPlan: params.immediate ? 'FREE' : current.planCode,
    subscriptionStatus: 'CANCELLED',
  });

  return { subscription: updated, entitlements };
}

export async function downgradeUserToFreePlan(user: UserDTO) {
  const subs = await db.findAll(
    'subscriptions',
    (s) => s.userId === user.id && s.planCode !== 'FREE' && (s.status === 'ACTIVE' || s.status === 'PAST_DUE')
  );
  const nowIso = new Date().toISOString();
  for (const s of subs) {
    await db.updateById('subscriptions', s.id, {
      status: 'CANCELLED',
      cancelledAt: nowIso,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: nowIso,
    });
  }

  await db.updateById('users', user.id, {
    subscriptionPlan: 'FREE',
    subscriptionStatus: 'ACTIVE',
  });

  await recordAuditLog({
    actor: user,
    action: 'SUBSCRIPTION_DOWNGRADED_FREE',
    resourceType: 'User',
    resourceId: user.id,
    status: 'SUCCESS',
    details: 'Switched account to Starter Free (₹0); all existing contracts and analyses preserved.',
  });

  const entitlements = await getUserEntitlements({
    id: user.id,
    subscriptionPlan: 'FREE',
    subscriptionStatus: 'ACTIVE',
  });

  return { entitlements };
}

export function renderInvoiceReceiptHtml(invoice: InvoiceRecord): string {
  const plan = getPlanDefinition(invoice.planCode);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Invoice ${invoice.invoiceNumber} — ContractGuardAI</title>
  <style>
    body { font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif; color: #171918; margin: 40px; max-width: 720px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #C2A15F; padding-bottom: 16px; margin-bottom: 24px; }
    .brand { font-size: 20px; font-weight: 700; color: #171918; letter-spacing: -0.02em; }
    .sub { font-size: 12px; color: #5B615A; margin-top: 4px; }
    .meta { text-align: right; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; }
    th, td { border-bottom: 1px solid #D9DCD6; padding: 12px 8px; text-align: left; font-size: 13px; }
    th { background: #F4F3EF; font-weight: 600; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .total { font-weight: 700; font-size: 15px; background: #F4F3EF; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">ContractGuardAI</div>
      <div class="sub">Tax Invoice &amp; Payment Receipt</div>
    </div>
    <div class="meta">
      <div><strong>Invoice #:</strong> ${invoice.invoiceNumber}</div>
      <div><strong>Issued:</strong> ${new Date(invoice.issuedAt).toLocaleDateString('en-IN')}</div>
      <div><strong>Status:</strong> ${invoice.status}</div>
    </div>
  </div>
  <div>
    <strong>Billed To:</strong><br/>
    ${invoice.billingName}<br/>
    <span style="color:#5B615A">${invoice.billingEmail}</span>
  </div>
  <table>
    <thead>
      <tr>
        <th>Subscription Plan</th>
        <th>Billing Period</th>
        <th class="num">Amount (INR)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${plan.name} (${invoice.planCode})</td>
        <td>${new Date(invoice.periodStart).toLocaleDateString('en-IN')} — ${invoice.periodEnd ? new Date(invoice.periodEnd).toLocaleDateString('en-IN') : 'Ongoing'}</td>
        <td class="num">₹${invoice.subtotalInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
      </tr>
      <tr>
        <td colspan="2">GST (18% included)</td>
        <td class="num">₹${invoice.taxInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
      </tr>
      <tr class="total">
        <td colspan="2">Total Paid (INR)</td>
        <td class="num">₹${invoice.totalInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}
