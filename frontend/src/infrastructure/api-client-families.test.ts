import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient } from './api-client';

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  globalThis.fetch = fetchMock;
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof respond>) {
  const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { path, init };
}

describe('apiClient families', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads my family with the session cookie', async () => {
    const fetchMock = respond(200, { family: null });

    expect(await apiClient.fetchMyFamily()).toEqual({ family: null });

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/families/mine');
    expect(init.credentials).toBe('include');
  });

  it('adds or re-roles a member with PUT and a JSON role', async () => {
    const fetchMock = respond(204);

    await apiClient.setFamilyMember('f/1', 'u 1', 'child');

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/admin/families/f%2F1/members/u%201');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ role: 'child' });
  });

  it('removes a member as admin with DELETE', async () => {
    const fetchMock = respond(204);

    await apiClient.removeAdminFamilyMember('f1', 'u 1');

    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/admin/families/f1/members/u%201');
    expect(init.method).toBe('DELETE');
  });

  it('surfaces the error code of a 409', async () => {
    respond(409, { code: 'ALREADY_IN_FAMILY', message: 'x' });

    const error = await apiClient
      .setFamilyMember('f1', 'u1', 'adult')
      .catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('ALREADY_IN_FAMILY');
  });

  it('leaves the family and removes a member', async () => {
    const fetchMock = respond(204);
    await apiClient.leaveFamily();
    expect(lastCall(fetchMock).path).toBe('/families/mine/leave');

    const removal = respond(204);
    await apiClient.removeFamilyMember('u 1');
    expect(lastCall(removal).path).toBe('/families/mine/members/u%201');
    expect(lastCall(removal).init.method).toBe('DELETE');
  });

  it('attaches and detaches a client with PUT and DELETE', async () => {
    const attach = respond(204);
    await apiClient.attachClientToFamily('f1', 'budget');
    expect(lastCall(attach).path).toBe('/admin/families/f1/clients/budget');
    expect(lastCall(attach).init.method).toBe('PUT');

    const detach = respond(204);
    await apiClient.detachClientFromFamily('f1', 'budget');
    expect(lastCall(detach).init.method).toBe('DELETE');
  });

  it('surfaces a 409 from revoking family-derived access with its status', async () => {
    respond(409, {
      code: 'ACCESS_FROM_FAMILY',
      message: 'Accès via la famille',
    });

    const error = await apiClient
      .revokeClientAccess('budget', 'u1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe('Accès via la famille');
  });
});
