import { pbkdf2Sync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import cfg from '../aihub.config.json';
import { derive } from '../apps/web/src/ui/lock';
import { secretError } from '../apps/web/src/github/setup';
import { GitHubError } from '../apps/web/src/github/client';

describe('password lock', () => {
  it('derives the same verifier as the hashing recipe in the README', async () => {
    const salt = '00112233445566778899aabbccddeeff';
    const want = pbkdf2Sync('correct horse', Buffer.from(salt, 'hex'), 310000, 64, 'sha256').subarray(0, 32).toString('hex');
    expect((await derive('correct horse', salt)).verifier).toBe(want);
    expect((await derive('wrong horse', salt)).verifier).not.toBe(want);
  });
  it('config holds a hash, not a password', () => {
    expect(cfg.lockHash).toMatch(/^[0-9a-f]{64}$/);
    expect(cfg.lockSalt).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('secret save errors', () => {
  it('explains missing token permissions', () => {
    expect(secretError(new GitHubError(403, 'Resource not accessible by personal access token', '/x'), 'a/b')).toMatch(/Secrets: Read and write/);
    expect(secretError(new GitHubError(401, 'Bad credentials', '/x'), 'a/b')).toMatch(/expired or revoked/);
  });
});
