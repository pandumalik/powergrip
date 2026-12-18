import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTenantConfig } from '@/context/TenantConfigContext';
import { useTheme } from '@/context/ThemeContext';
import { api, errorMessage, isAbortError } from '@/services/api';
import { Layers, Lock, Mail, ArrowRight } from 'lucide-react';
import { Alert, Button, Field, Input, cn } from '@/components/ui';

/** Demo directory accounts: buttons prefill the email only, never a password. */
const DEMO_ACCOUNTS = {
  admin: 'admin@powergrip.internal',
  manager: 'manager@powergrip.internal',
  employee: 'employee@powergrip.internal',
} as const;

export const LoginPage: React.FC = () => {
  const { loginWithGoogle, loginWithCredentials } = useAuth();
  const { config } = useTenantConfig();
  const { isDark } = useTheme();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessageText, setErrorMessage] = useState<string | null>(null);

  // Google OAuth client id comes only from the backend (/auth/config).
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [authConfigLoaded, setAuthConfigLoaded] = useState(false);
  const googleBtnContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getAuthConfig(controller.signal)
      .then((cfg) => {
        if (!controller.signal.aborted) setGoogleClientId(cfg.googleClientId || null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !isAbortError(err)) setGoogleClientId(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuthConfigLoaded(true);
      });
    return () => controller.abort();
  }, []);

  // Handle the Google ID token from the Google Identity Services button.
  // The backend verifies the token and derives the identity from it.
  const handleGoogleCredentialResponse = useCallback(
    async (response: GoogleCredentialResponse) => {
      if (!response.credential) return;
      setIsSubmitting(true);
      setErrorMessage(null);
      try {
        await loginWithGoogle({ credential: response.credential });
      } catch (err) {
        setErrorMessage(errorMessage(err, 'Google authentication failed'));
      } finally {
        setIsSubmitting(false);
      }
    },
    [loginWithGoogle],
  );

  // Initialize Google Identity Services once the client id is known
  useEffect(() => {
    if (!googleClientId) return;

    const renderGsiButton = () => {
      const gsi = window.google?.accounts?.id;
      if (gsi && googleBtnContainerRef.current) {
        try {
          gsi.initialize({
            client_id: googleClientId,
            callback: handleGoogleCredentialResponse,
            auto_select: false,
            cancel_on_tap_outside: true,
          });

          googleBtnContainerRef.current.innerHTML = '';
          gsi.renderButton(googleBtnContainerRef.current, {
            theme: isDark ? 'filled_black' : 'outline',
            size: 'large',
            shape: 'rectangular',
            text: 'continue_with',
            // GSI accepts 200-400px; fit the card so phones never overflow.
            width: Math.max(200, Math.min(400, googleBtnContainerRef.current.clientWidth || 320)),
          });
        } catch (err) {
          console.warn('Google Identity button initialization notice:', err);
        }
      }
    };

    if (window.google?.accounts?.id) {
      renderGsiButton();
      return undefined;
    }

    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (window.google?.accounts?.id) {
        renderGsiButton();
        window.clearInterval(timer);
      } else if (attempts >= 50) {
        window.clearInterval(timer);
      }
    }, 300);

    return () => window.clearInterval(timer);
  }, [googleClientId, handleGoogleCredentialResponse, isDark]);

  // Trigger Google OAuth 2.0 popup (token client flow); the access token is verified server-side.
  const triggerGoogleLoginPopup = () => {
    if (!googleClientId) return;

    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      setErrorMessage('Google Identity Services library is still loading. Please try again in a moment.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const client = oauth2.initTokenClient({
        client_id: googleClientId,
        scope: 'email profile openid',
        callback: async (tokenResponse) => {
          if (tokenResponse.error || !tokenResponse.access_token) {
            setIsSubmitting(false);
            setErrorMessage(
              `Google sign-in was cancelled or encountered an error: ${tokenResponse.error || 'no access token'}`,
            );
            return;
          }
          try {
            await loginWithGoogle({ accessToken: tokenResponse.access_token });
          } catch (err) {
            setErrorMessage(errorMessage(err, 'Failed to authenticate Google session'));
          } finally {
            setIsSubmitting(false);
          }
        },
      });

      client.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setIsSubmitting(false);
      setErrorMessage(errorMessage(err, 'Failed to initiate Google authentication popup'));
    }
  };

  const selectDemoAccount = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('');
    setErrorMessage(null);
  };

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setErrorMessage('Please enter your corporate email address');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter your password');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await loginWithCredentials(email.trim(), password);
    } catch (err) {
      setErrorMessage(errorMessage(err, 'Invalid credentials. Please verify your email or sign in with Google.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const demoOptions: Array<{ email: string; role: string; name: string; title: string }> = [
    { email: DEMO_ACCOUNTS.admin, role: 'Admin', name: 'Sarah J.', title: 'Executive' },
    { email: DEMO_ACCOUNTS.manager, role: 'Manager', name: 'Marcus V.', title: 'Squad lead' },
    { email: DEMO_ACCOUNTS.employee, role: 'Employee', name: 'Elena R.', title: 'Engineer' },
  ];

  return (
    <div className="min-h-dvh bg-canvas text-fg flex flex-col">
      <header className="h-14 px-4 sm:px-6 flex items-center border-b border-line">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-primary-on" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-fg leading-tight truncate">{config.appName}</p>
            <p className="text-xs text-fg-subtle truncate">{config.tagline}</p>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-start sm:items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-sm sm:max-w-md">
          <div className="rounded-xl border border-line bg-surface shadow-card p-5 sm:p-8">
            <div className="mb-6">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-fg">Sign in</h1>
              <p className="text-sm text-fg-subtle mt-1">Use your Google workspace account or corporate email.</p>
            </div>

            {errorMessageText && (
              <Alert tone="danger" className="mb-5">
                {errorMessageText}
              </Alert>
            )}

            {/* Google sign-in */}
            <div className="space-y-3">
              <Button
                fullWidth
                onClick={triggerGoogleLoginPopup}
                disabled={isSubmitting || !googleClientId}
                loading={isSubmitting}
                className="h-10"
              >
                {!isSubmitting && (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden>
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                )}
                Continue with Google
              </Button>

              {/* Native Google Identity button (if initialized) */}
              {googleClientId && <div ref={googleBtnContainerRef} className="flex justify-center min-w-0 overflow-hidden" />}

              {authConfigLoaded && !googleClientId && (
                <p className="text-xs text-fg-subtle">Google sign-in is not configured.</p>
              )}
            </div>

            <div className="flex items-center gap-3 my-6" role="separator" aria-label="or">
              <span className="h-px flex-1 bg-line" />
              <span className="text-xs text-fg-subtle">or use your corporate email</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            {/* Keycloak demo directory quick-fill */}
            <fieldset className="mb-5">
              <legend className="text-xs font-medium text-fg-muted mb-2">Demo accounts (fills the email)</legend>
              <div className="grid grid-cols-3 gap-2">
                {demoOptions.map((opt) => {
                  const selected = email === opt.email;
                  return (
                    <button
                      key={opt.email}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectDemoAccount(opt.email)}
                      className={cn(
                        'min-w-0 px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors duration-150',
                        selected
                          ? 'border-primary bg-brand-500/10'
                          : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2/50',
                      )}
                    >
                      <span className={cn('block text-sm font-medium truncate', selected ? 'text-primary-fg' : 'text-fg')}>
                        {opt.role}
                      </span>
                      <span className="block text-xs text-fg-subtle truncate mt-0.5">{opt.name}</span>
                      <span className="hidden sm:block text-xs text-fg-subtle truncate">{opt.title}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <form onSubmit={handleStandardLogin} className="space-y-4" noValidate>
              <Field label="Email">
                {({ id, describedBy }) => (
                  <div className="relative">
                    <Mail className="w-4 h-4 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder="name@company.com"
                      className="pl-9"
                    />
                  </div>
                )}
              </Field>

              <Field label="Password">
                {({ id, describedBy }) => (
                  <div className="relative">
                    <Lock className="w-4 h-4 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete="current-password"
                      className="pl-9"
                    />
                  </div>
                )}
              </Field>

              <Button type="submit" variant="primary" fullWidth loading={isSubmitting} className="h-10">
                {isSubmitting ? 'Signing in…' : 'Sign in'}
                {!isSubmitting && <ArrowRight className="w-4 h-4" aria-hidden />}
              </Button>
            </form>
          </div>
        </div>
      </main>

      <footer className="px-4 sm:px-6 py-4 border-t border-line text-xs text-fg-subtle text-center sm:text-left">
        &copy; {new Date().getFullYear()} {config.appName}
      </footer>
    </div>
  );
};
