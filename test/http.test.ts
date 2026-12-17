import { describe, expect, it } from 'vitest';
import {
  HttpError,
  extractBearerToken,
  formatPrBody,
  parseRepoSlug,
  readJsonBody,
  validateCommentPayload,
  validateIssuePayload,
  validatePullRequestPayload,
} from '../src/http';

describe('HTTP helpers and validation', () => {
  it('parses valid owner/repo slugs and rejects traversal', () => {
    expect(parseRepoSlug('pphatdev/pphat.me')).toEqual({
      full: 'pphatdev/pphat.me',
      owner: 'pphatdev',
      name: 'pphat.me',
    });
    expect(() => parseRepoSlug('../secret')).toThrow(HttpError);
    expect(() => parseRepoSlug('pphatdev/..')).toThrow(HttpError);
    expect(() => parseRepoSlug('invalid')).toThrow(HttpError);
  });

  it('extracts Bearer token or throws 401', () => {
    const okReq = new Request('https://bot.test', { headers: { authorization: 'Bearer ghu_abc123' } });
    expect(extractBearerToken(okReq)).toBe('ghu_abc123');

    const missingReq = new Request('https://bot.test');
    expect(() => extractBearerToken(missingReq)).toThrow(HttpError);
  });

  it('leaves base unset when omitted, so the default branch can be resolved later', () => {
    const payload = validatePullRequestPayload({
      repo: 'pphatdev/pphat.me',
      title: 'feat(seo): add feed',
      body: 'Added RSS feed.',
      head: 'feat/rss-feed',
      issue: '42',
      mention: 'pphatdev',
    });

    expect(payload).toEqual({
      repo: 'pphatdev/pphat.me',
      title: 'feat(seo): add feed',
      body: 'Added RSS feed.',
      head: 'feat/rss-feed',
      base: undefined,
      issue: 42,
      mention: '@pphatdev',
      draft: false,
    });

    expect(() =>
      validatePullRequestPayload({
        repo: 'pphatdev/pphat.me',
        title: 'bad',
        body: 'bad',
        head: 'master',
        base: 'master',
      }),
    ).toThrow(HttpError);
  });

  it('formats PR body with mention and Closes #issue without duplication', () => {
    expect(formatPrBody({ body: 'Summary', issue: 12, mention: '@pphatdev' })).toBe(
      '@pphatdev\n\nSummary\n\nCloses #12',
    );
    expect(formatPrBody({ body: 'cc @pphatdev\nFixes #12', issue: 12, mention: '@pphatdev' })).toBe(
      'cc @pphatdev\nFixes #12',
    );
  });

  it('rejects non-JSON content types', async () => {
    const req = new Request('https://bot.test/api/pulls', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    await expect(readJsonBody(req)).rejects.toThrow(HttpError);
  });

  it('validates issue and comment payloads', () => {
    expect(
      validateIssuePayload({
        repo: 'pphatdev/pphat.me',
        title: 'fix: broken link',
        body: 'Details here.',
        labels: ['bug', 'seo'],
        assignees: ['@pphatdev'],
      }),
    ).toEqual({
      repo: 'pphatdev/pphat.me',
      title: 'fix: broken link',
      body: 'Details here.',
      labels: ['bug', 'seo'],
      assignees: ['pphatdev'],
      mention: undefined,
    });

    expect(
      validateCommentPayload({
        repo: 'pphatdev/pphat.me',
        issue: '42',
        body: 'Verified.',
      }),
    ).toEqual({
      repo: 'pphatdev/pphat.me',
      issueNumber: 42,
      body: 'Verified.',
    });
  });
});
