/**
 * The only post-login destination the app follows: a relative /authorize link (the flow that
 * sent the user to sign in). Anything else (absolute URL, protocol-relative `//host`, another
 * path) is ignored, so a crafted `redirect` cannot turn the callback page into an open redirect.
 */
export function safeAuthorizeRedirect(value: string | null): string | null {
  return value?.startsWith('/authorize?') ? value : null;
}

export type PostLoginDestination =
  | { kind: 'app'; to: string }
  | { kind: 'authorize'; href: string };

/**
 * Where the callback page goes once the session exists. A pending family invitation is shown
 * first (the sign-in link is kept in `redirect`, validated here and again by /famille); otherwise
 * the /authorize flow resumes, otherwise the profile.
 */
export function postLoginDestination(
  redirect: string | null,
  hasInvitations: boolean,
): PostLoginDestination {
  const safe = safeAuthorizeRedirect(redirect);
  if (hasInvitations) {
    return {
      kind: 'app',
      to: safe ? `/famille?redirect=${encodeURIComponent(safe)}` : '/famille',
    };
  }
  return safe ? { kind: 'authorize', href: safe } : { kind: 'app', to: '/' };
}
