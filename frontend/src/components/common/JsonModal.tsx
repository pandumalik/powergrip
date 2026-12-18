import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Braces } from 'lucide-react';
import { Alert, Button, Modal } from '@/components/ui';

interface JsonModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  data: unknown;
  /** Optional line under the title. */
  description?: React.ReactNode;
}

export const JsonModal: React.FC<JsonModalProps> = ({ isOpen, onClose, title, data, description }) => {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!isOpen) return null;

  const jsonString = JSON.stringify(data, null, 2);

  const handleCopy = async () => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Clipboard access is blocked in this browser context.');
    }
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={title}
      description={description}
      icon={Braces}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon={copied ? Check : Copy} onClick={() => void handleCopy()}>
            {copied ? 'Copied' : 'Copy JSON'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {copyError && <Alert tone="danger">{copyError}</Alert>}
        <pre className="text-xs text-fg font-mono leading-relaxed overflow-x-auto p-4 bg-surface-2 rounded-lg border border-line">
          {jsonString}
        </pre>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? 'JSON copied to clipboard' : ''}
      </span>
    </Modal>
  );
};
