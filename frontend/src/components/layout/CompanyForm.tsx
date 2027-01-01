import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button, Field, Input } from '@/components/ui';
import { companyAddress } from '@/utils/company';

/** Sends people to their company's own address, where they sign in. `onCancel` is set when one is already open. */
export const CompanyForm: React.FC<{ companyUrl: string; onCancel?: () => void }> = ({ companyUrl, onCancel }) => {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const address = companyAddress(companyUrl, code);
    if (address) window.location.assign(address);
    else setError('Enter your company code: 3 to 30 letters, numbers or hyphens.');
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <Field label="Company code" hint="The first part of your PowerGrip address. Ask your administrator if you do not know it." error={error}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoComplete="organization"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
            required
            placeholder="acme"
            className="min-h-12"
          />
        )}
      </Field>
      <Button type="submit" variant="primary" fullWidth icon={ArrowRight} className="min-h-12">
        Continue
      </Button>
      {onCancel && (
        <Button fullWidth onClick={onCancel} className="min-h-12">
          Cancel
        </Button>
      )}
    </form>
  );
};
