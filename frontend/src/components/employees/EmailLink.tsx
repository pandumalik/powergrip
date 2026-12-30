import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconButton, cn } from '@/components/ui';

/** Email address that opens the mail app when clicked, with a copy button. */
export const EmailLink: React.FC<{ email: string; className?: string }> = ({ email, className }) => {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 2000);
    return () => window.clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      // Browsers only offer the clipboard on HTTPS and localhost.
      await navigator.clipboard.writeText(email);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    // Rows around it open the employee details on click.
    <span className={cn('flex items-center gap-1 min-w-0 max-w-full', className)} onClick={(e) => e.stopPropagation()}>
      <a
        href={`mailto:${encodeURIComponent(email).replace('%40', '@')}`}
        title={`Write an email to ${email}`}
        className="inline-flex items-center min-h-10 sm:min-h-0 min-w-0 text-fg-subtle hover:text-primary-fg hover:underline"
      >
        <span className="truncate">{email}</span>
      </a>
      <IconButton
        icon={result === 'copied' ? Check : Copy}
        label={`Copy ${email}`}
        size="sm"
        onClick={copy}
        className={cn('sm:-my-1.5', result === 'copied' && '!text-success')}
      />
      <span role="status" className={result === 'failed' ? 'text-xs text-danger whitespace-nowrap' : 'sr-only'}>
        {result === 'copied' ? 'Email copied' : result === 'failed' ? 'Copy failed' : ''}
      </span>
    </span>
  );
};
