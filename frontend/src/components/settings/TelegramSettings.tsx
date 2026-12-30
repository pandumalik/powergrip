import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { Alert, Badge, Button, Field, IconButton, Input, LoadingState, Modal, Select, cn } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import {
  api,
  errorMessage,
  isAbortError,
  type BotPurpose,
  type TelegramBot,
  type TelegramBots,
  type TelegramConnection,
} from '@/services/api';

const TEXT: Record<BotPurpose, { bot: string; mine: string; about: string }> = {
  timesheet: {
    bot: 'Timesheets',
    mine: 'Timesheet reminders',
    about: 'A private reminder every weekday morning and afternoon. Reply to it to log your work.',
  },
  monitoring: {
    bot: 'Monitoring',
    mine: 'Monitoring alerts',
    about: 'A private message when a service goes down or recovers.',
  },
};

const POLL_MS = 3000;

export const TelegramSettings: React.FC = () => {
  const { permissions } = useAuth();
  // Changing a bot can enable or disconnect the Admin's own messages, so load them again.
  const [botChanges, setBotChanges] = useState(0);
  return (
    <div className="space-y-8">
      <MyConnections key={botChanges} />
      {permissions.role === 'Admin' && <BotRegistration onChanged={() => setBotChanges((n) => n + 1)} />}
    </div>
  );
};

const MyConnections: React.FC = () => {
  const [connections, setConnections] = useState<TelegramConnection[] | null>(null);
  const [link, setLink] = useState<{ purpose: BotPurpose; url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState<BotPurpose | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const rows = await api.getTelegramConnections(signal);
      setConnections(rows);
      setLink((l) => (l && rows.some((r) => r.purpose === l.purpose && r.account) ? null : l));
    } catch (err) {
      if (!isAbortError(err)) setError(errorMessage(err, 'Could not load your Telegram settings'));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // The connection is made in Telegram, so watch for it while a link is open.
  useEffect(() => {
    if (!link) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (Date.now() > Date.parse(link.expiresAt)) {
        setLink(null);
        setError('The link has expired. Choose Enable to get a new one.');
      } else {
        void load(controller.signal);
      }
    }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [link, load]);

  const run = async (purpose: BotPurpose, action: () => Promise<void>) => {
    setBusy(purpose);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const enable = (purpose: BotPurpose) =>
    run(purpose, async () => setLink({ purpose, ...(await api.connectTelegram(purpose)) }));
  const disable = (purpose: BotPurpose) =>
    run(purpose, async () => {
      await api.disconnectTelegram(purpose);
      await load();
    });

  return (
    <section aria-label="My Telegram messages" className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-fg">My Telegram messages</h2>
        <p className="text-sm text-fg-muted mt-0.5">Messages are sent to you privately, and only after you enable them.</p>
      </div>
      {error && (
        <Alert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!connections && !error && <LoadingState />}
      <ul className="space-y-3">
        {connections?.map(({ purpose, available, account }) => (
          <li key={purpose} className="rounded-lg border border-line p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-fg flex flex-wrap items-center gap-2">
                  {TEXT[purpose].mine}
                  <Badge tone={account ? 'success' : 'neutral'}>{account ? 'On' : 'Off'}</Badge>
                </p>
                <p className="text-xs text-fg-subtle mt-1 break-words">
                  {account
                    ? `Connected to ${account}`
                    : available
                      ? TEXT[purpose].about
                      : 'Not available yet: an Admin has to choose a bot first.'}
                </p>
              </div>
              {account ? (
                <Button loading={busy === purpose} onClick={() => disable(purpose)} aria-label={`Turn off ${TEXT[purpose].mine}`}>
                  Turn off
                </Button>
              ) : (
                link?.purpose !== purpose && (
                  <Button
                    variant="primary"
                    disabled={!available}
                    loading={busy === purpose}
                    onClick={() => enable(purpose)}
                    aria-label={`Enable ${TEXT[purpose].mine}`}
                  >
                    Enable
                  </Button>
                )
              )}
            </div>
            {link?.purpose === purpose && !account && (
              <div role="status" className="rounded-lg bg-surface-2/60 border border-line p-3 space-y-3">
                <p className="text-sm text-fg-muted">
                  Open Telegram and press <strong className="text-fg">Start</strong>. This link is personal, works once and
                  expires in 15 minutes.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-2 h-10 sm:h-9 px-3.5 rounded-lg text-sm font-medium bg-primary text-primary-on hover:bg-primary-hover transition-colors duration-150"
                  >
                    <ExternalLink className="w-4 h-4" aria-hidden />
                    Open Telegram
                  </a>
                  <Button variant="ghost" onClick={() => setLink(null)}>
                    Cancel
                  </Button>
                </div>
                <p className="text-xs text-fg-subtle">Waiting for Telegram…</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

const BotRegistration: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const [data, setData] = useState<TelegramBots | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<TelegramBot | null>(null);
  const [removing, setRemoving] = useState<TelegramBot | null>(null);
  const [switching, setSwitching] = useState<{ purpose: BotPurpose; botId: string | null; connected: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getTelegramBots(controller.signal)
      .then(setData)
      .catch((err) => {
        if (!isAbortError(err)) setError(errorMessage(err, 'Could not load the bots'));
      });
    return () => controller.abort();
  }, []);

  const saved = (next: TelegramBots) => {
    setData(next);
    onChanged();
  };

  const run = async (action: () => Promise<TelegramBots>) => {
    setBusy(true);
    setError(null);
    try {
      saved(await action());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setRemoving(null);
      setSwitching(null);
    }
  };
  const choose = (purpose: BotPurpose, botId: string | null) => run(() => api.chooseTelegramBot(purpose, botId));

  const usedFor = (id: string) => data?.uses.filter((u) => u.botId === id) ?? [];

  return (
    <>
      <section aria-label="Bots" className="space-y-3 pt-6 border-t border-line">
        <div>
          <h2 className="text-sm font-semibold text-fg flex items-center gap-2">
            Bots <Badge>Admin only</Badge>
          </h2>
          <p className="text-sm text-fg-muted mt-0.5">
            Send /newbot to @BotFather in Telegram to create a bot, then add it here with its token.
          </p>
        </div>

        <BotForm onSaved={saved} />

        {error && (
          <Alert tone="danger" onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}
        {!data && !error && <LoadingState label="Checking the bots with Telegram…" />}
        {data && data.bots.length > 0 && (
          <ul aria-label="Added bots" className="rounded-lg border border-line divide-y divide-line">
            {data.bots.map((bot) => (
              <li key={bot.id} className="p-3 sm:px-4 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-fg flex flex-wrap items-center gap-2">
                    <span className="break-words min-w-0">{bot.nickname}</span>
                    <Badge tone={bot.error ? 'danger' : 'success'}>{bot.error ? 'Not working' : 'Working'}</Badge>
                  </p>
                  <p className="text-xs text-fg-subtle mt-1 break-words">
                    {bot.error ?? `@${bot.username}`}
                    {usedFor(bot.id).length > 0 && ` · Used for ${usedFor(bot.id).map((u) => TEXT[u.purpose].bot).join(' and ')}`}
                  </p>
                </div>
                <IconButton icon={Pencil} label={`Edit ${bot.nickname}`} disabled={busy} onClick={() => setEditing(bot)} />
                <IconButton
                  icon={Trash2}
                  variant="danger-ghost"
                  label={`Remove ${bot.nickname}`}
                  disabled={busy}
                  onClick={() => setRemoving(bot)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {data && (
        <section aria-label="Bot for each purpose" className="space-y-3 pt-6 border-t border-line">
          <div>
            <h2 className="text-sm font-semibold text-fg">Which bot sends what</h2>
            <p className="text-sm text-fg-muted mt-0.5">
              {data.bots.length > 0 ? 'You can use the same bot for both. Changes are saved right away.' : 'Add a bot above first.'}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {data.uses.map(({ purpose, botId, connected }) => (
              <Field
                key={purpose}
                label={TEXT[purpose].bot}
                hint={`${connected} ${connected === 1 ? 'person' : 'people'} connected`}
              >
                {({ id, describedBy }) => (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    value={botId ?? ''}
                    disabled={busy || data.bots.length === 0}
                    onChange={(e) => {
                      const next = e.target.value || null;
                      if (connected > 0) setSwitching({ purpose, botId: next, connected });
                      else void choose(purpose, next);
                    }}
                  >
                    <option value="">{data.envFallback ? 'Bot from the server settings' : 'None'}</option>
                    {data.bots.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.nickname}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ))}
          </div>
        </section>
      )}

      {editing && (
        <Modal open onClose={() => setEditing(null)} title="Edit bot" icon={Pencil} size="sm">
          <BotForm
            bot={editing}
            onSaved={(next) => {
              saved(next);
              setEditing(null);
            }}
          />
        </Modal>
      )}

      <ConfirmationModal
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => run(() => api.removeTelegramBot(removing!.id))}
        isLoading={busy}
        title="Remove this bot?"
        message="Its token is deleted from PowerGrip. The bot itself stays in Telegram."
        itemName={removing?.nickname}
        confirmLabel="Remove bot"
      />
      <ConfirmationModal
        isOpen={switching !== null}
        onClose={() => setSwitching(null)}
        onConfirm={() => choose(switching!.purpose, switching!.botId)}
        isLoading={busy}
        isDestructive={false}
        variant="warning"
        title={`Change the ${switching ? TEXT[switching.purpose].bot : ''} bot?`}
        message={`${switching?.connected} connected ${switching?.connected === 1 ? 'person has' : 'people have'} to enable Telegram again, because a bot can only write to people who started it.`}
        confirmLabel="Change bot"
      />
    </>
  );
};

/** Adds a bot, or edits the given one. */
const BotForm: React.FC<{ bot?: TelegramBot; onSaved: (bots: TelegramBots) => void }> = ({ bot, onSaved }) => {
  const [nickname, setNickname] = useState(bot?.nickname ?? '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await api.saveTelegramBot({ nickname, token }, bot?.id);
      setNickname('');
      setToken('');
      onSaved(next);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      aria-label={bot ? 'Edit bot' : 'Add bot'}
      onSubmit={submit}
      className={cn('space-y-4', !bot && 'rounded-lg border border-line p-4')}
    >
      {!bot && <h3 className="text-sm font-medium text-fg">Add a bot</h3>}
      <div className={cn('grid grid-cols-1 gap-4', !bot && 'sm:grid-cols-2')}>
        <Field label="Nickname" required>
          {({ id }) => (
            <Input
              id={id}
              required
              maxLength={50}
              autoComplete="off"
              placeholder="Office bot"
              value={nickname}
              disabled={busy}
              onChange={(e) => setNickname(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={bot ? 'New token' : 'Token'}
          hint={bot ? 'Leave empty to keep the current token.' : 'Stored encrypted and never shown again.'}
          required={!bot}
        >
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="password"
              required={!bot}
              autoComplete="new-password"
              spellCheck={false}
              placeholder="123456789:AAE…"
              value={token}
              disabled={busy}
              onChange={(e) => setToken(e.target.value)}
              className="font-mono"
            />
          )}
        </Field>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" icon={bot ? undefined : Plus} loading={busy} className="w-full sm:w-auto">
          {bot ? 'Save changes' : 'Add bot'}
        </Button>
      </div>
    </form>
  );
};
