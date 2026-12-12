// GA4 events sent through the Google tag already on every page (GTM-NHCWT24D,
// see components/analytics/GoogleTagManager). No second loader is added here.
// Never pass personal data (emails, names) in params.

type Params = Record<string, unknown>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function track(event: string, params: Params = {}) {
  if (typeof window === "undefined") return;
  try {
    // The head snippet defines window.gtag; fall back to the same dataLayer push it makes.
    const gtag: (...args: unknown[]) => void =
      typeof window.gtag === "function"
        ? window.gtag
        : function () {
            window.dataLayer = window.dataLayer || [];
            // eslint-disable-next-line prefer-rest-params
            window.dataLayer.push(arguments);
          };
    gtag("event", event, params);
  } catch {
    // Analytics must never break the app.
  }
}

// Sends an event at most once per key in this browser (e.g. a purchase per payment id).
export function trackOnce(key: string, event: string, params: Params = {}) {
  if (typeof window === "undefined") return;
  const k = `ga_sent:${key}`;
  try {
    if (window.localStorage.getItem(k)) return;
    window.localStorage.setItem(k, "1");
  } catch {
    // Storage blocked: still send it.
  }
  track(event, params);
}

export function trackPurchase(opts: { transactionId: string; valueCents: number; itemId: string; itemName: string }) {
  const value = Math.round(opts.valueCents) / 100;
  trackOnce(`purchase:${opts.transactionId}`, "purchase", {
    transaction_id: opts.transactionId,
    value,
    currency: "USD",
    items: [{ item_id: opts.itemId, item_name: opts.itemName, price: value, quantity: 1 }],
  });
}

export function trackBeginCheckout(opts: { valueCents: number; itemId: string; itemName: string }) {
  const value = Math.round(opts.valueCents) / 100;
  track("begin_checkout", {
    value,
    currency: "USD",
    items: [{ item_id: opts.itemId, item_name: opts.itemName, price: value, quantity: 1 }],
  });
}
