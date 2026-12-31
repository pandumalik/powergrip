/** Sign-in on Keycloak's own page (authorization code flow with PKCE), so MFA and company login rules apply. */
export interface KeycloakConfig {
  authUrl: string;
  clientId: string;
}

export interface SsoResult {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

const STORAGE_KEY = 'powergrip_sso';

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const randomText = (): string => base64Url(crypto.getRandomValues(new Uint8Array(32)));

export async function startSso({ authUrl, clientId }: KeycloakConfig): Promise<void> {
  // Browsers only offer crypto.subtle on https and localhost.
  if (!window.isSecureContext) throw new Error('Single sign-on needs PowerGrip to be opened over https.');
  const codeVerifier = randomText();
  const state = randomText();
  const redirectUri = window.location.origin + window.location.pathname;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ state, codeVerifier, redirectUri }));
  window.location.assign(
    `${authUrl}?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid',
      state,
      code_challenge: base64Url(new Uint8Array(digest)),
      code_challenge_method: 'S256',
    })}`,
  );
}

/** Checks Keycloak's answer against what this tab stored. `null` when the URL holds no answer. */
export function readSsoAnswer(search: string, stored: string | null): SsoResult | null {
  const params = new URLSearchParams(search);
  const state = params.get('state');
  const code = params.get('code');
  if (!state || (!code && !params.has('error'))) return null;
  const pending = stored ? JSON.parse(stored) : null;
  if (pending?.state !== state) throw new Error('This sign-in was not started here. Please try again.');
  if (!code) throw new Error('Single sign-on was cancelled or refused by Keycloak.');
  return { code, codeVerifier: pending.codeVerifier, redirectUri: pending.redirectUri };
}

/** Reads Keycloak's answer once and removes it from the address bar. */
export function takeSsoAnswer(): SsoResult | null {
  const { search, pathname, hash } = window.location;
  const params = new URLSearchParams(search);
  if (!params.has('state')) return null;
  const stored = sessionStorage.getItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  window.history.replaceState(null, '', pathname + hash);
  return readSsoAnswer(search, stored);
}
