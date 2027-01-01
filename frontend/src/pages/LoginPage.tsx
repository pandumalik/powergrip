import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { useTenantConfig } from '@/context/TenantConfigContext';
import { api, errorMessage, isAbortError } from '@/services/api';
import { startSso, takeSsoAnswer } from '@/utils/sso';
import type { KeycloakConfig } from '@/utils/sso';
import { currentCompany } from '@/utils/company';
import { Eye, EyeOff, KeyRound, Layers, Moon, Sun } from 'lucide-react';
import { CompanyForm } from '@/components/layout/CompanyForm';
import { BrandLogo } from '@/components/layout/BrandLogo';
import { LoginIllustration } from '@/components/layout/LoginIllustration';
import { Alert, Avatar, Button, Field, IconButton, Input, cn } from '@/components/ui';

/** Local Keycloak demo users. Only `npm run dev` has them: a production build drops this list and its section. */
const DEMO_ACCOUNTS = import.meta.env.DEV
  ? [
      { email: 'admin@powergrip.internal', role: 'Admin', firstName: 'Sarah', lastName: 'Jenkins' },
      { email: 'manager@powergrip.internal', role: 'Manager', firstName: 'Marcus', lastName: 'Vance' },
      { email: 'employee@powergrip.internal', role: 'Employee', firstName: 'Elena', lastName: 'Rostova' },
    ]
  : [];

/** `launching`: signed in, and the illustration plays its liftoff before the app shows. `arriving`: just signed out. */
export const LoginPage: React.FC<{ launching: boolean; arriving: boolean }> = ({ launching, arriving }) => {
  const { loginWithGoogle, loginWithCredentials, loginWithSso } = useAuth();
  const { config, companyUrl } = useTenantConfig();
  const { isDark, toggleTheme } = useTheme();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isRequesting, setIsSubmitting] = useState(false);
  const isSubmitting = isRequesting || launching;
  const [errorMessageText, setErrorMessage] = useState<string | null>(null);

  // Google OAuth client id comes only from the backend (/auth/config).
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [keycloak, setKeycloak] = useState<KeycloakConfig | null>(null);
  const [authConfigLoaded, setAuthConfigLoaded] = useState(false);
  const [changingCompany, setChangingCompany] = useState(false);
  const company = companyUrl ? currentCompany(companyUrl, window.location) : null;
  const choosingCompany = !!companyUrl && (!company || changingCompany);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getAuthConfig(controller.signal)
      .then((cfg) => {
        if (controller.signal.aborted) return;
        setGoogleClientId(cfg.googleClientId || null);
        setKeycloak(cfg.keycloak);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !isAbortError(err)) setGoogleClientId(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuthConfigLoaded(true);
      });
    return () => controller.abort();
  }, []);

  // Back from Keycloak's sign-in page.
  useEffect(() => {
    void (async () => {
      try {
        const answer = takeSsoAnswer();
        if (!answer) return;
        setIsSubmitting(true);
        await loginWithSso(answer);
      } catch (err) {
        setErrorMessage(errorMessage(err, 'Single sign-on failed'));
      }
      setIsSubmitting(false);
    })();
  }, [loginWithSso]);

  const handleSso = async () => {
    if (!keycloak) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await startSso(keycloak);
    } catch (err) {
      setErrorMessage(errorMessage(err, 'Could not start single sign-on'));
      setIsSubmitting(false);
    }
  };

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
    passwordRef.current?.focus();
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

  return (
    <div
      className={cn(
        'relative min-h-dvh flex flex-col text-fg',
        'lg:grid lg:grid-cols-[minmax(0,1fr)_30rem] xl:grid-cols-[minmax(0,1fr)_34rem] lg:grid-rows-[minmax(27rem,54dvh)_1fr]',
      )}
    >
      {/* Brand band. The card overlaps its lower edge. */}
      <header
        data-login-band
        className={cn(
          'bg-primary text-primary-on px-5 pt-5 pb-24',
          'lg:col-span-full lg:col-start-1 lg:row-start-1 lg:flex lg:flex-col lg:px-14 lg:py-8',
        )}
      >
        <div className="flex items-center gap-2.5 w-full max-w-md sm:px-4 lg:px-0 lg:max-w-none mx-auto">
          <BrandLogo logo={config.branding.logo} className="w-9 h-9">
            <Layers className="w-6 h-6 shrink-0" aria-hidden />
          </BrandLogo>
          <p className="text-lg font-semibold truncate">{config.appName}</p>
          <IconButton
            icon={isDark ? Sun : Moon}
            label={isDark ? 'Light theme' : 'Dark theme'}
            variant="secondary"
            onClick={toggleTheme}
            className="ml-auto lg:absolute lg:top-4 lg:right-14 lg:z-10"
          />
        </div>

        <div className="flex flex-1 items-center gap-4 lg:gap-8 w-full max-w-md sm:px-4 lg:px-0 lg:max-w-none mx-auto mt-5 lg:mt-0 lg:pr-[32rem] xl:pr-[38rem]">
          <div className="min-w-0 flex-1 lg:max-w-sm">
            <p className="text-3xl font-semibold tracking-tight">
              <span className="lg:hidden">Welcome back</span>
              <span className="hidden lg:inline">Sign in to</span>
            </p>
            <p className="hidden lg:block text-2xl mt-1 break-words">{config.appName}</p>
            <p className="text-sm mt-1 lg:mt-5">
              {config.tagline}
              <span className="hidden lg:inline">. Clients, projects, assets and who can access them, in one place.</span>
            </p>
          </div>
          <LoginIllustration launching={launching} arriving={arriving} className="w-32 -my-5 shrink-0 lg:hidden xl:block xl:w-72 xl:my-0" />
        </div>
      </header>

      <main className="w-full max-w-md lg:max-w-none mx-auto -mt-16 px-4 pb-8 lg:mt-0 lg:py-16 lg:px-0 lg:pr-14 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:self-center">
        {/* Extra fill on desktop: more of the band lies behind the card there, and small text needs the contrast. */}
        <div className="glass lg:bg-[linear-gradient(rgb(var(--glass-fill)/0.6),rgb(var(--glass-fill)/0.6))] rounded-[2rem] p-6 sm:p-8 lg:p-10">
          <p className="text-sm lg:text-base text-fg-muted">
            <span className="hidden lg:inline">Welcome to </span>
            <span className="font-semibold text-primary-fg">{config.appName}</span>
            <span className="lg:hidden"> account</span>
          </p>
          <h1 className="text-3xl lg:text-4xl font-semibold tracking-tight text-fg mt-1 mb-6 lg:mb-8">
            {choosingCompany ? 'Find your company' : 'Sign in'}
          </h1>

          {errorMessageText && (
            <Alert tone="danger" className="mb-5">
              {errorMessageText}
            </Alert>
          )}

          {choosingCompany ? (
            <CompanyForm companyUrl={companyUrl} onCancel={company ? () => setChangingCompany(false) : undefined} />
          ) : (
            <>
              {company && (
                <p className="flex items-center justify-between gap-3 mb-5 text-sm text-fg-muted">
                  <span className="min-w-0 truncate">
                    Company: <span className="font-semibold text-fg">{company}</span>
                  </span>
                  <Button size="sm" onClick={() => setChangingCompany(true)} disabled={isSubmitting}>
                    Change
                  </Button>
                </p>
              )}
              {keycloak && (
                <Button
                  fullWidth
                  icon={KeyRound}
                  onClick={() => void handleSso()}
                  disabled={isSubmitting}
                  className="min-h-12 mb-3"
                >
                  Single sign-on
                </Button>
              )}
              <Button
                fullWidth
                onClick={triggerGoogleLoginPopup}
                disabled={isSubmitting || !googleClientId}
                className="min-h-12"
              >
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
                Sign in with Google
              </Button>
              {authConfigLoaded && !googleClientId && (
                <p className="text-xs text-fg-subtle mt-2">Google sign-in is not configured.</p>
              )}

              <div className="flex items-center gap-3 my-6" role="separator" aria-label="or">
                <span className="h-px flex-1 bg-line" />
                <span className="text-xs text-fg-subtle">or use your work email</span>
                <span className="h-px flex-1 bg-line" />
              </div>

              <form onSubmit={handleStandardLogin} className="space-y-5" noValidate>
                <Field label="Email address">
                  {({ id, describedBy }) => (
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
                      className="min-h-12"
                    />
                  )}
                </Field>

                <Field label="Password">
                  {({ id, describedBy }) => (
                    <div className="relative">
                      <Input
                        ref={passwordRef}
                        id={id}
                        aria-describedby={describedBy}
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        autoComplete="current-password"
                        className="min-h-12 pr-12"
                      />
                      <IconButton
                        icon={showPassword ? EyeOff : Eye}
                        label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((shown) => !shown)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2"
                      />
                    </div>
                  )}
                </Field>

                <Button type="submit" variant="primary" fullWidth loading={isSubmitting} className="min-h-12">
                  {isSubmitting ? 'Signing in…' : 'Sign in'}
                </Button>
              </form>
            </>
          )}
        </div>
      </main>

      {import.meta.env.DEV && !companyUrl && (
        <section
          aria-labelledby="demo-accounts-heading"
          className="w-full max-w-md lg:max-w-none mx-auto px-4 pb-8 lg:px-14 lg:py-10 lg:col-start-1 lg:row-start-2"
        >
          <h2 id="demo-accounts-heading" className="text-base font-medium text-fg">
            Login as
          </h2>
          <p className="text-xs text-fg-subtle mt-1">Development only. Fills in the email.</p>
          <div className="grid grid-cols-3 gap-3 lg:gap-5 mt-4 lg:max-w-lg">
            {DEMO_ACCOUNTS.map((account) => {
              const selected = email === account.email;
              return (
                <button
                  key={account.email}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectDemoAccount(account.email)}
                  className={cn(
                    'min-w-0 px-2 py-4 lg:py-5 rounded-lg border flex flex-col items-center text-center cursor-pointer transition-colors duration-150',
                    selected
                      ? 'border-primary bg-brand-500/10'
                      : 'border-line bg-surface/60 hover:border-line-strong hover:bg-surface-2/50',
                  )}
                >
                  <Avatar name={`${account.firstName} ${account.lastName}`} size="lg" />
                  <span className="w-full text-sm font-medium text-fg truncate mt-3">
                    {account.firstName} {account.lastName}
                  </span>
                  <span className="text-xs text-fg-subtle">{account.role}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
