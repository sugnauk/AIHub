/** Minimal GitHub REST client for the browser (fine-grained personal access token). */

export class GitHubError extends Error {
  constructor(public status: number, message: string, public path: string) {
    super(message);
  }
}

interface CacheEntry { etag: string; data: unknown }

export class GitHub {
  private cache = new Map<string, CacheEntry>();
  rateRemaining = 5000;
  constructor(private token: string) {}

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const url = path.startsWith('http') ? path : `https://api.github.com${path}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const cached = method === 'GET' ? this.cache.get(url) : undefined;
    if (cached) headers['If-None-Match'] = cached.etag;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    const rem = res.headers.get('x-ratelimit-remaining');
    if (rem) this.rateRemaining = Number(rem);
    if (res.status === 304 && cached) return cached.data as T;
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) throw new GitHubError(res.status, (data as { message?: string })?.message ?? res.statusText, path);
    const etag = res.headers.get('etag');
    if (method === 'GET' && etag) this.cache.set(url, { etag, data });
    return data as T;
  }

  get<T = any>(path: string) {
    return this.request<T>('GET', path);
  }
  post<T = any>(path: string, body?: unknown) {
    return this.request<T>('POST', path, body ?? {});
  }
  patch<T = any>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, body);
  }
  put<T = any>(path: string, body?: unknown) {
    return this.request<T>('PUT', path, body ?? {});
  }
  del<T = any>(path: string) {
    return this.request<T>('DELETE', path);
  }

  /** GET that returns null on 404 instead of throwing. */
  async maybe<T = any>(path: string): Promise<T | null> {
    try {
      return await this.get<T>(path);
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }
}
