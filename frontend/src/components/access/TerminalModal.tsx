import React, { useCallback, useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import type { AccessGrant } from '@/types';
import { Button, Modal } from '@/components/ui';
import { TerminalView } from './TerminalView';
import { grantValidity } from './grantUtils';

interface TerminalModalProps {
  grant: AccessGrant;
  onClose: () => void;
}

export const TerminalModal: React.FC<TerminalModalProps> = ({ grant, onClose }) => {
  const [hasEnded, setHasEnded] = useState(false);
  const markEnded = useCallback(() => setHasEnded(true), []);
  const validity = grantValidity(grant);

  return (
    <Modal
      open
      onClose={onClose}
      busy={!hasEnded}
      size="xl"
      icon={SquareTerminal}
      title={grant.inventory?.name || 'Terminal'}
      description={validity.detail || validity.label}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {hasEnded ? 'Close' : 'Disconnect'}
        </Button>
      }
    >
      <div className="space-y-3">
        <TerminalView grantId={grant.id} className="h-[60vh]" onEnd={markEnded} />
      </div>
    </Modal>
  );
};
