import React from 'react';
import { Alert } from '@/components/ui';

/** Inline banner showing a backend error message inside a client modal or page. */
export const FormErrorBanner: React.FC<{ message: string | null; className?: string }> = ({ message, className }) =>
  message ? (
    <Alert tone="danger" className={className}>
      {message}
    </Alert>
  ) : null;
