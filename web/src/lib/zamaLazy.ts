// Loads Zama's SDK only when needed (or when the browser is idle), so the page draws fast on phones.
type ZamaModule = typeof import('./zama');

let mod: Promise<ZamaModule> | undefined;
const load = () => (mod ??= import('./zama'));

/** Warm up Zama's engine and key once the page has rendered and the browser is idle. */
export function warmZama(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const start = () => load().then((m) => m.getZama()).then(resolve, reject);
    if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 2500 });
    else setTimeout(start, 600);
  });
}

export const encryptOrder: ZamaModule['encryptOrder'] = async (...args) => (await load()).encryptOrder(...args);
export const decryptPrivate: ZamaModule['decryptPrivate'] = async (...args) => (await load()).decryptPrivate(...args);
export const decryptPublicWithProof: ZamaModule['decryptPublicWithProof'] = async (...args) =>
  (await load()).decryptPublicWithProof(...args);
