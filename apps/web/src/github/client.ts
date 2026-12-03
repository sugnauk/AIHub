/** Minimal GitHub REST client for the browser (fine-grained personal access token). */

export const TOKEN_SETTINGS_URL = 'https://github.com/settings/personal-access-tokens';

/** Which fine-grained token permission a REST path needs. */
export function permissionFor(path: string): string {
  if (/\/actions\/secrets/.test(path)) return 'Secrets';
  if (/\/contents\/\.github\/workflows/.test(path)) return 'Workflows';
  if (/\/actions\//.test(path)) return 'Actions';
  if (/\/pulls/.test(path)) return 'Pull requests';
  if (/\/(issues|labels)/.test(path)) return 'Issues';
  if (/\/(contents|git)\//.test(path)) return 'Contents';
  return 'Issues, Pull requests and Contents';
}

/** Turn GitHub's terse permission errors into something you can act on. */
export function friendlyGitHubMessage(status: number, message: string, path: string): string {
  const repo = /\/repos\/([^/]+\/[^/]+)/.exec(path)?.[1];
  if (status === 403 && /not accessible by (personal access token|integration)/i.test(message))
    return `Your GitHub token isn't allowed to change ${permissionFor(path)} on ${repo ?? 'this repository'}. Edit the token at ${TOKEN_SETTINGS_URL}: select both game repos, then set Issues, Pull requests, Contents, Actions, Secrets and Workflows to "Read and write".`;
  if (status === 401) return `GitHub rejected your token (expired or revoked). Sign out (⎋) and connect with a new one.`;
  if (status === 404 && repo && /^\/repos\/[^/]+\/[^/]+$/.test(path)) return `Can't see ${repo}: give your GitHub token access to it at ${TOKEN_SETTINGS_URL}.`;
  return message;
}

export class GitHubError extends Error {
  /** GitHub's own message */
  readonly raw: string;
  constructor(public status: number, message: string, public path: string) {
    super(friendlyGitHubMessage(status, message, path));
    this.raw = message;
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
