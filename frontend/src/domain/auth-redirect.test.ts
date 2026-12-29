import { describe, expect, it } from 'vitest';
import { postLoginDestination, safeAuthorizeRedirect } from './auth-redirect';

describe('safeAuthorizeRedirect', () => {
  it('keeps a relative /authorize link, query included', () => {
    expect(
      safeAuthorizeRedirect('/authorize?client_id=home-family&state=a%2Fb'),
    ).toBe('/authorize?client_id=home-family&state=a%2Fb');
  });

  it.each([
    null,
    '',
    '/authorize',
    '/authorizex?a=1',
    '//evil.example/authorize?x=1',
    'https://evil.example/authorize?x=1',
    'javascript:alert(1)',
    '/famille',
    ' /authorize?client_id=a',
  ])('drops %j', (value) => {
    expect(safeAuthorizeRedirect(value)).toBeNull();
  });
});

describe('postLoginDestination', () => {
  const link = '/authorize?client_id=a&state=b';

  it('resumes the authorize flow, as before, without an invitation', () => {
    expect(postLoginDestination(link, false)).toEqual({
      kind: 'authorize',
      href: link,
    });
  });

  it('goes to the profile without redirect or with a foreign one', () => {
    expect(postLoginDestination(null, false)).toEqual({ kind: 'app', to: '/' });
    expect(postLoginDestination('https://evil.example/x?y=1', false)).toEqual({
      kind: 'app',
      to: '/',
    });
  });

  it('shows the invitation first and keeps the authorize link', () => {
    expect(postLoginDestination(link, true)).toEqual({
      kind: 'app',
      to: `/famille?redirect=${encodeURIComponent(link)}`,
    });
  });

  it('shows the invitation without carrying an unsafe redirect', () => {
    expect(postLoginDestination('//evil.example/authorize?x=1', true)).toEqual({
      kind: 'app',
      to: '/famille',
    });
  });
});
