import React from 'react';
import { Copy, Check, Braces } from 'lucide-react';
import { Button, Modal } from '@/components/ui';

interface JsonModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  data: unknown;
  /** Optional line under the title. */
  description?: React.ReactNode;
}

export const JsonModal: React.FC<JsonModalProps> = ({ isOpen, onClose, title, data, description }) => {
  const [copied, setCopied] = React.useState(false);

  if (!isOpen) return null;

  const jsonString = JSON.stringify(data, null, 2);

  const handleCopy = () => {
    navigator.clipboard.writeText(jsonString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
          <Button variant="primary" icon={copied ? Check : Copy} onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy JSON'}
          </Button>
        </>
      }
    >
      <pre className="text-xs text-fg font-mono leading-relaxed overflow-x-auto p-4 bg-surface-2 rounded-lg border border-line">
        {jsonString}
      </pre>
      <span className="sr-only" aria-live="polite">
        {copied ? 'JSON copied to clipboard' : ''}
      </span>
    </Modal>
  );
};
