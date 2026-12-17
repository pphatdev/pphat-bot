import type { FetchLike } from './github/client';
import { checkInstallationStatus, createPullRequestAsBot } from './github/service';
import {
  HttpError,
  extractBearerToken,
  jsonResponse,
  readJsonBody,
  validatePullRequestPayload,
} from './http';
import type { ApiErrorBody, Env } from './types';

export async function handleRequest(
  request: Request,
  env: Env,
  fetchImpl?: FetchLike,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  try {
    if (pathname === '/') {
      if (request.method !== 'GET') {
        return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Use GET.' }, 405);
      }
      return jsonResponse({
        ok: true,
        service: 'pphat-bot',
        appUrl: env.APP_PAGE_URL || 'https://github.com/apps/pphat',
        installUrl: env.APP_INSTALL_URL || 'https://github.com/apps/pphat/installations/new',
        endpoints: ['GET /health', 'GET /api/installation?repo=owner/repo', 'POST /api/pulls'],
      });
    }

    if (pathname === '/health') {
      if (request.method !== 'GET') {
        return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Use GET.' }, 405);
      }
      return jsonResponse({
        ok: true,
        configured: Boolean(env.PPHAT_APP_ID?.trim() && env.PPHAT_APP_PRIVATE_KEY?.trim()),
      });
    }

    if (pathname === '/api/installation') {
      if (request.method !== 'GET') {
        return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Use GET.' }, 405);
      }
      const token = extractBearerToken(request);
      const repo = url.searchParams.get('repo') || '';
      if (!repo) {
        throw new HttpError(400, 'INVALID_REPO', 'Query parameter "repo" is required (e.g. ?repo=owner/repo).');
      }
      const result = await checkInstallationStatus(token, repo, env, fetchImpl);
      return jsonResponse(result);
    }

    if (pathname === '/api/pulls') {
      if (request.method !== 'POST') {
        return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, 405);
      }
      const token = extractBearerToken(request);
      const rawBody = await readJsonBody(request);
      const payload = validatePullRequestPayload(rawBody);
      const result = await createPullRequestAsBot(token, payload, env, fetchImpl);
      return jsonResponse(result, result.alreadyExists ? 200 : 201);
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
