/** @jest-environment node */
import { readAdminJson, requestFailure, RequestError, validUserId } from '../../../supabase/functions/_shared/admin-request';

const request = (body: string) => new Request('https://example.invalid', { method: 'POST', body });

describe('privileged request boundary', () => {
  it('accepts a JSON object', async () => {
    expect(await readAdminJson(request('{"x":1}'))).toEqual({ x: 1 });
  });
  it.each(['null', '[]', '{', '"x"'])('rejects malformed or non-object body %s', async body => {
    await expect(readAdminJson(request(body))).rejects.toMatchObject({ status: 400 });
  });
  it('rejects an oversized streamed body without a content-length header', async () => {
    await expect(readAdminJson(request('x'.repeat(65537)))).rejects.toMatchObject({ status: 413 });
  });
  it('rejects an oversized declared content-length', async () => {
    await expect(readAdminJson(new Request('https://example.invalid', {
      method: 'POST', body: '{}', headers: { 'content-length': '70000' },
    }))).rejects.toMatchObject({ status: 413 });
  });
  it('redacts unexpected provider and internal errors', async () => {
    const response = requestFailure(new Error('private database details'), {});
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'Internal server error' });
  });
  it('preserves deliberate client-safe messages and statuses', async () => {
    const response = requestFailure(new RequestError(403, 'Forbidden'), {});
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden' });
  });
  it('validates user identifiers', () => {
    expect(validUserId('abcd')).toBe(false);
    expect(validUserId('b5bb8c37-c6ff-ec28-1abe-8056a3f54276')).toBe(true);
  });
});
