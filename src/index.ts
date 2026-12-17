import type { FetchLike } from './github/client';
import {
  checkInstallationStatus,
  createCommentAsBot,
  createIssueAsBot,
  createPullRequestAsBot,
} from './github/service';
import { handleMarketplaceWebhook } from './marketplace';
import {
  HttpError,
  extractBearerToken,
  jsonResponse,
  readJsonBody,
  validateCommentPayload,
  validateIssuePayload,
  validatePullRequestPayload,
} from './http';
import type { ApiErrorBody, Env } from './types';

function assertMethod(request: Request, expected: 'GET' | 'POST'): Response | null {
  if (request.method !== expected) {
    return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED', message: `Use ${expected}.` }, 405);
  }
  return null;
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetchImpl?: FetchLike,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  try {
    if (pathname === '/') {
      const wrongMethod = assertMethod(request, 'GET');
      if (wrongMethod) return wrongMethod;
      return jsonResponse({
        ok: true,
        service: 'pphat-bot',
        appUrl: env.APP_PAGE_URL || 'https://github.com/apps/pphat',
        installUrl: env.APP_INSTALL_URL || 'https://github.com/apps/pphat/installations/new',
        endpoints: [
          'GET /health',
          'GET /api/installation?repo=owner/repo',
          'POST /api/issues',
          'POST /api/pulls',
          'POST /api/comments',
          'POST /api/marketplace/webhook',
        ],
      });
    }

    if (pathname === '/health') {
      const wrongMethod = assertMethod(request, 'GET');
      if (wrongMethod) return wrongMethod;
      return jsonResponse({
        ok: true,
        configured: Boolean(env.PPHAT_APP_ID?.trim() && env.PPHAT_APP_PRIVATE_KEY?.trim()),
      });
    }

    if (pathname === '/api/installation') {
      const wrongMethod = assertMethod(request, 'GET');
      if (wrongMethod) return wrongMethod;
      const token = extractBearerToken(request);
      const repo = url.searchParams.get('repo') || '';
      if (!repo) {
        throw new HttpError(400, 'INVALID_REPO', 'Query parameter "repo" is required (e.g. ?repo=owner/repo).');
      }
      const result = await checkInstallationStatus(token, repo, env, fetchImpl);
      return jsonResponse(result);
    }

    if (pathname === '/api/issues') {
      const wrongMethod = assertMethod(request, 'POST');
      if (wrongMethod) return wrongMethod;
      const token = extractBearerToken(request);
      const rawBody = await readJsonBody(request);
      const payload = validateIssuePayload(rawBody);
      const result = await createIssueAsBot(token, payload, env, fetchImpl);
      return jsonResponse(result, 201);
    }

    if (pathname === '/api/pulls') {
      const wrongMethod = assertMethod(request, 'POST');
      if (wrongMethod) return wrongMethod;
      const token = extractBearerToken(request);
      const rawBody = await readJsonBody(request);
      const payload = validatePullRequestPayload(rawBody);
      const result = await createPullRequestAsBot(token, payload, env, fetchImpl);
      return jsonResponse(result, result.alreadyExists ? 200 : 201);
    }

    if (pathname === '/api/comments') {
      const wrongMethod = assertMethod(request, 'POST');
      if (wrongMethod) return wrongMethod;
      const token = extractBearerToken(request);
      const rawBody = await readJsonBody(request);
      const payload = validateCommentPayload(rawBody);
      const result = await createCommentAsBot(token, payload, env, fetchImpl);
      return jsonResponse(result, 201);
    }

    if (pathname === '/api/marketplace/webhook') {
      const wrongMethod = assertMethod(request, 'POST');
      if (wrongMethod) return wrongMethod;
      const result = await handleMarketplaceWebhook(request, env);
      return jsonResponse(result);
    }

    return jsonResponse({ ok: false, error: 'NOT_FOUND', message: 'Endpoint not found.' }, 404);
  } catch (error) {
    if (error instanceof HttpError) {
      const body: ApiErrorBody = {
        ok: false,
        error: error.code,
        message: error.message,
        ...(error.extra ?? {}),
      };
      return jsonResponse(body, error.status);
    }

    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error('Unhandled pphat-bot error:', message);
    return jsonResponse(
      { ok: false, error: 'INTERNAL_ERROR', message: 'Internal server error.' },
      500,
    );
  }
}

const worker: ExportedHandler<Env> = {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};

export default worker;
