declare global {
  interface Window {
    Cashfree?: (config: { mode: 'sandbox' | 'production' }) => {
      checkout: (options: {
        paymentSessionId: string;
        redirectTarget?: '_self' | '_blank' | '_modal';
      }) => Promise<{ error?: { message?: string }; redirect?: boolean; paymentDetails?: unknown }>;
    };
  }
}

let sdkLoadPromise: Promise<void> | null = null;

export function loadCashfreeSdk(): Promise<void> {
  if (typeof window !== 'undefined' && window.Cashfree) {
    return Promise.resolve();
  }
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://sdk.cashfree.com/js/v3/cashfree.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Cashfree Checkout SDK')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      sdkLoadPromise = null;
      reject(new Error('Failed to load Cashfree Checkout SDK. Check internet connection.'));
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

export async function launchCashfreeCheckout(params: {
  paymentSessionId: string;
  environment: 'sandbox' | 'production';
  redirectTarget?: '_self' | '_modal';
}): Promise<{ error?: { message?: string }; redirect?: boolean; paymentDetails?: unknown }> {
  await loadCashfreeSdk();
  if (!window.Cashfree) {
    throw new Error('Cashfree Checkout SDK is unavailable in this browser');
  }
  const cashfree = window.Cashfree({ mode: params.environment });
  return cashfree.checkout({
    paymentSessionId: params.paymentSessionId,
    redirectTarget: params.redirectTarget ?? '_modal',
  });
}
