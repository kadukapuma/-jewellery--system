import { Agent } from 'undici';
import { z } from 'zod';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

// Talks to the system provider's Task Manager (Help Desk). Every call goes out from this server
// with the X-Api-Key header, so the key is never sent to the browser.

export const TIMEOUT_MS = 20_000;

export const MESSAGES = {
  notConfigured: 'The help desk is not configured yet. Please contact your system provider.',
  unreachable: 'Could not reach the help desk right now. Please try again shortly.',
  unauthorised: 'The help desk connection is not authorised. Please contact your system provider.',
  notFound: 'Request not found.',
  failed: 'The help desk could not handle this request. Please try again shortly.',
};

// Overridable in tests.
let options = { ...env.taskManager, fetch: (...args) => globalThis.fetch(...args) };
let insecureAgent;
let feedCache;

export function setTaskManagerOptions(next) {
  feedCache = undefined;
  options = { ...options, ...next };
}

export function isConfigured() {
  return Boolean(options.url && options.key);
}

export function branchCode() {
  return options.branchCode || '';
}

async function call(method, path, body) {
  if (!isConfigured()) throw new HttpError(503, MESSAGES.notConfigured, 'HELPDESK_NOT_CONFIGURED');

  let response;
  try {
    response = await options.fetch(`${options.url}${path}`, {
      method,
      redirect: 'error',
      ...(options.verifySSL === false && {
        dispatcher: insecureAgent ??= new Agent({ connect: { rejectUnauthorized: false } }),
      }),
      headers: { Accept: 'application/json', 'X-Api-Key': options.key },
      body, // FormData sets its own multipart Content-Type with the boundary
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // DNS failure, refused connection, timeout ...
    throw new HttpError(502, MESSAGES.unreachable, 'HELPDESK_UNREACHABLE');
  }

  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  if (response.ok) return json ?? {};
  if (path === '/integration/announcements' && [404, 422].includes(response.status)) {
    throw new HttpError(502, 'Could not load system updates.');
  }

  switch (response.status) {
    case 401:
    case 403:
      throw new HttpError(502, MESSAGES.unauthorised, 'HELPDESK_UNAUTHORISED');
    case 404:
      throw new HttpError(404, MESSAGES.notFound);
    case 422: {
      const err = new HttpError(422, json?.message || 'Please check the details and try again.');
      err.errors = json?.errors ?? {};
      throw err;
    }
    default:
      throw new HttpError(502, MESSAGES.failed, 'HELPDESK_ERROR');
  }
}

const announcementResponse = z.object({
  success: z.literal(true).optional(), // Some Task Manager installations return only data.
  data: z.object({
    site_id: z.int().positive(),
    items: z.array(z.object({
      id: z.int().positive(),
      title: z.string(),
      message: z.string(),
      created_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
    })),
  }),
});

async function fetchFeed() {
  const result = announcementResponse.safeParse(await call('GET', '/integration/announcements'));
  if (!result.success) throw new HttpError(502, 'Could not load system updates.');
  const { site_id, items } = result.data.data;
  items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  const unique = new Map();
  for (const item of items) if (!unique.has(item.id)) unique.set(item.id, item);
  return { site_id, items: [...unique.values()] };
}

// One integration key per deployment. Share pending requests, never user-specific flags.
export function getAnnouncements() {
  if (feedCache && Date.now() < feedCache.expires) return feedCache.promise;
  const entry = { expires: Infinity };
  entry.promise = fetchFeed().then(feed => {
    entry.expires = Date.now() + 30_000;
    return feed;
  }, error => {
    entry.expires = 0;
    throw error;
  });
  feedCache = entry;
  return entry.promise;
}

export async function getMeta() {
  const json = await call('GET', '/integration/meta');
  return json.data ?? { task_types: [], priorities: [] };
}

export async function listRequests() {
  const json = await call('GET', '/integration/requests');
  return json.data ?? [];
}

export async function getRequest(id) {
  const json = await call('GET', `/integration/requests/${encodeURIComponent(id)}`);
  return json.data ?? null;
}

// fields: plain text fields; files: [{ buffer, originalname, mimetype }] (from multer)
export async function createRequest(fields, files = []) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== '') form.append(key, String(value));
  }
  for (const file of files) {
    form.append('files[]', new Blob([file.buffer], { type: file.mimetype }), file.originalname);
  }
  return call('POST', '/integration/requests', form);
}
