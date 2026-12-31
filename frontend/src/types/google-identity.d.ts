// Minimal typings for the subset of Google Identity Services used by the login page.
// The script is loaded from https://accounts.google.com/gsi/client in index.html.

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

interface GoogleAccounts {
  id: {
    initialize(config: {
      client_id: string;
      callback: (response: GoogleCredentialResponse) => void;
      auto_select?: boolean;
      cancel_on_tap_outside?: boolean;
    }): void;
    renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
    disableAutoSelect(): void;
  };
  oauth2: {
    initTokenClient(config: {
      client_id: string;
      scope: string;
      callback: (response: GoogleTokenResponse) => void;
    }): GoogleTokenClient;
  };
}

interface Window {
  google?: { accounts?: GoogleAccounts };
}

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
}
