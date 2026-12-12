// ============================================================
// UXLLY Billing — Stripe client + customer helpers
// Needs: npm i stripe
// Env:   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
//
// We pin the Stripe API version so response shapes can't change under you
// when you bump the SDK. Version-dependent fields are read through `any`.
// ============================================================

import Stripe from "stripe";
import { db } from "@/lib/db";

let client: Stripe | null = null;

export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

export function getStripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is not set");
  if (!client) {
    client = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: "2024-06-20" as never,
      maxNetworkRetries: 2,
    });
  }
  return client;
}

export async function getOrCreateAccount(userId: string) {
  return db.billingAccount.upsert({ where: { userId }, create: { userId }, update: {} });
}

/**
 * True when Stripe says a customer does not exist for the current key. This happens when the
 * saved ID was made under another Stripe account or mode (test vs live), or was deleted.
 */
export function isMissingCustomer(e: unknown): boolean {
  const err = e as { code?: string; statusCode?: number; message?: string; raw?: { code?: string; message?: string } };
  const code = err?.code || err?.raw?.code;
  const msg = err?.raw?.message || err?.message || "";
  return (code === "resource_missing" || err?.statusCode === 404) && /no such customer/i.test(msg);
}

/** Ask Stripe whether a saved customer still exists for the current key. Other errors are rethrown. */
async function customerExists(customerId: string): Promise<boolean> {
  try {
    const c = await getStripe().customers.retrieve(customerId);
    return !(c as { deleted?: boolean }).deleted;
  } catch (e) {
    const err = e as { code?: string; statusCode?: number };
    if (isMissingCustomer(e) || err?.code === "resource_missing" || err?.statusCode === 404) return false;
    throw e;
  }
}

/**
 * Forget a dead customer ID. Cards and a subscription stored with it belong to that customer, so
 * they can't be used with the current key either and are cleared too. Credits are not touched.
 * Only the row that still holds this exact ID is changed, so two requests at once are safe.
 */
async function dropDeadCustomer(userId: string, deadId: string) {
  console.warn(`[BILLING] Stripe customer ${deadId} for user ${userId} does not exist for the current key; replacing it`);
  await db.billingAccount.updateMany({
    where: { userId, stripeCustomerId: deadId },
    data: {
      stripeCustomerId: null,
      defaultPaymentMethod: null,
      autoReloadEnabled: false,
      stripeSubscriptionId: null,
      planKey: null,
      planStatus: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    },
  });
  return getOrCreateAccount(userId);
}

/**
 * The user's billing account with a customer ID that Stripe recognises, or null if there is none.
 * Never creates a customer: use this for read-only screens such as the card list.
 */
export async function getLiveCustomer(userId: string) {
  let account = await getOrCreateAccount(userId);
  if (account.stripeCustomerId && !(await customerExists(account.stripeCustomerId))) {
    account = await dropDeadCustomer(userId, account.stripeCustomerId);
  }
  return { customerId: account.stripeCustomerId, account };
}

export async function ensureCustomer(userId: string) {
  const deadId = (await getOrCreateAccount(userId)).stripeCustomerId;
  const { customerId: liveId, account } = await getLiveCustomer(userId);
  if (liveId) return { customerId: liveId, account };
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
  const customer = await getStripe().customers.create(
    { email: user?.email ?? undefined, name: user?.name ?? undefined, metadata: { userId } },
    // A replacement needs its own key: reusing "cust:<userId>" could hand back the dead customer.
    { idempotencyKey: deadId ? `cust:${userId}:replaces:${deadId}` : `cust:${userId}` }
  );
  // Only fill an empty slot, so a request racing this one can't overwrite a newer ID.
  await db.billingAccount.updateMany({
    where: { userId, stripeCustomerId: null },
    data: { stripeCustomerId: customer.id },
  });
  const updated = await getOrCreateAccount(userId);
  return { customerId: updated.stripeCustomerId ?? customer.id, account: updated };
}

/** Friendly message from a Stripe error. */
export function stripeMessage(e: unknown): string {
  const err = e as { message?: string; raw?: { message?: string } };
  return err?.raw?.message || err?.message || "Payment failed";
}
