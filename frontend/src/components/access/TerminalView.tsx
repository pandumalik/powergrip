import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { api } from '@/services/api';
import { Alert, Button, cn } from '@/components/ui';

const GOOGLE_CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';

interface TerminalViewProps {
  grantId: string;
  className: string;
  onEnd?: () => void;
}

export const TerminalView: React.FC<TerminalViewProps> = ({ grantId, className, onEnd }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [googleSignIn, setGoogleSignIn] = useState<(() => void) | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current!;
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13 });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    fit.fit();
    terminal.write('Connecting…');
    let isConnected = false;
    let ended = 'The connection was lost.';

    const socket = api.openTerminal(grantId, () => ({ cols: terminal.cols, rows: terminal.rows }));
    const encoder = new TextEncoder();
    const send = (data: string | Uint8Array<ArrayBuffer>) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    };
    const signInWithGoogle = (clientId: string) => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        setGoogleError('Google sign-in is still loading or is blocked by the browser. Try again in a moment.');
        return;
      }
      setGoogleError(null);
      oauth2
        .initTokenClient({
          client_id: clientId,
          scope: GOOGLE_CLOUD_SCOPE,
          callback: ({ access_token, error }) => {
            if (error || !access_token) {
              setGoogleError(`Google did not authorize the connection (${error || 'no access token'}).`);
              return;
            }
            setGoogleSignIn(null);
            terminal.write('\r\nSigned in with Google. Opening the VM can take up to a minute…');
            terminal.focus();
            send(JSON.stringify({ googleToken: access_token, cols: terminal.cols, rows: terminal.rows }));
          },
        })
        .requestAccessToken({ prompt: 'select_account' });
    };
    socket.onopen = () => terminal.focus();
    socket.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      if (typeof e.data === 'string') {
        const message = JSON.parse(e.data) as { ended?: string; googleClientId?: string };
        const { googleClientId } = message;
        if (googleClientId) setGoogleSignIn(() => () => signInWithGoogle(googleClientId));
        if (message.ended) ended = message.ended;
        return;
      }
      if (!isConnected) terminal.reset();
      isConnected = true;
      terminal.write(new Uint8Array(e.data));
    };
    socket.onclose = () => {
      terminal.options.disableStdin = true;
      setGoogleSignIn(null);
      setGoogleError(null);
      setEndReason(ended);
      onEnd?.();
    };
    terminal.onData((data) => send(encoder.encode(data)));
    terminal.onResize(({ cols, rows }) => send(JSON.stringify({ cols, rows })));

    const keepKeysInTerminal = (e: KeyboardEvent) => e.stopPropagation();
    host.addEventListener('keydown', keepKeysInTerminal);
    const warnBeforeLeaving = (e: BeforeUnloadEvent) => {
      if (socket.readyState === WebSocket.OPEN) e.preventDefault();
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);

    return () => {
      observer.disconnect();
      host.removeEventListener('keydown', keepKeysInTerminal);
      window.removeEventListener('beforeunload', warnBeforeLeaving);
      socket.onclose = null;
      socket.close();
      terminal.dispose();
    };
  }, [grantId, onEnd]);

  return (
    <>
      {endReason && <Alert tone="warning">{endReason}</Alert>}
      {googleError && <Alert tone="danger">{googleError}</Alert>}
      {googleSignIn && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={googleSignIn}>
            Authorize with Google
          </Button>
          <p className="text-xs text-fg-subtle">Use a Google account that may connect to this VM.</p>
        </div>
      )}
      <div className={cn('rounded-lg bg-black p-2', className)}>
        <div ref={hostRef} className="h-full overflow-hidden" />
      </div>
    </>
  );
};
