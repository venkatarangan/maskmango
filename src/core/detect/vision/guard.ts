// MediaPipe's task library sends usage statistics to a Google endpoint (odml.pa.googleapis.com) from the
// page, every minute and when a detector is closed. MaskMango sends nothing anywhere, so before that
// library loads, any fetch to another origin is refused here (the strict Content-Security-Policy would
// refuse it too; this keeps it from being attempted and from showing up as a violation). Same-origin,
// blob: and data: requests pass untouched.

let installed = false;

export function isOffOrigin(url: string, origin: string): boolean {
  try {
    const u = new URL(url, origin);
    if (u.protocol === 'blob:' || u.protocol === 'data:' || u.protocol === 'about:') return false;
    return u.origin !== origin;
  } catch {
    return true;
  }
}

/** Installs the guard once; returns whether it was installed by this call. */
export function blockOffOriginFetch(target: { fetch: typeof fetch; location?: { origin: string } } = globalThis as never): boolean {
  if (installed) return false;
  installed = true;
  const origin = target.location?.origin ?? '';
  const real = target.fetch.bind(target);
  target.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isOffOrigin(url, origin)) return Promise.reject(new TypeError('Blocked: MaskMango does not contact other sites.'));
    return real(input, init);
  }) as typeof fetch;
  return true;
}

/** For tests. */
export function resetGuardForTests(): void {
  installed = false;
}
