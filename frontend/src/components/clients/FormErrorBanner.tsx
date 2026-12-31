import React from 'react';
import { Alert } from '@/components/ui';

export const FormErrorBanner: React.FC<{ message: string | null; className?: string }> = ({ message, className }) =>
  message ? (
    <Alert tone="danger" className={className}>
      {message}
    </Alert>
  ) : null;
