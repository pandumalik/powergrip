import React, { useState } from 'react';
import { Building2 } from 'lucide-react';
import { SearchableCreatableSelect } from '@/components/common/SearchableCreatableSelect';
import { Button, Field, Input, Modal } from '@/components/ui';
import { FormErrorBanner } from './FormErrorBanner';

export interface CreateClientForm {
  name: string;
  code: string;
  industry: string;
  billingEmail: string;
  country: string;
  city: string;
}

interface CreateClientModalProps {
  industries: string[];
  error: string | null;
  isSaving: boolean;
  onCreate: (form: CreateClientForm) => void;
  onClose: () => void;
}

const FORM_ID = 'create-client-form';

/** Onboard Client Modal. Form state lives here and resets when the modal unmounts. */
export const CreateClientModal: React.FC<CreateClientModalProps> = ({
  industries,
  error,
  isSaving,
  onCreate,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [industry, setIndustry] = useState(() => industries[0] || '');
  const [billingEmail, setBillingEmail] = useState('');
  const [country, setCountry] = useState('Indonesia');
  const [city, setCity] = useState('Jakarta');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !code) return;
    onCreate({ name, code, industry, billingEmail, country, city });
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      icon={Building2}
      title="Onboard client"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" loading={isSaving}>
            Create client
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-4">
        <FormErrorBanner message={error} />

        <Field label="Legal name" required>
          {({ id }) => (
            <Input
              id={id}
              type="text"
              required
              placeholder="PT Global Fintech Mandiri"
              value={name}
              onChange={(e) => setName(e.target.value)}
              data-autofocus
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Client code" required>
            {({ id }) => (
              <Input
                id={id}
                type="text"
                required
                placeholder="CLI-FINTECH"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono"
              />
            )}
          </Field>

          <Field label="Industry" hint="Pick one or type a new category.">
            {({ id, describedBy }) => (
              <SearchableCreatableSelect
                id={id}
                aria-describedby={describedBy}
                value={industry}
                onChange={setIndustry}
                options={industries}
                placeholder="Search or type new"
                createLabel="Use new category"
              />
            )}
          </Field>
        </div>

        <Field label="Billing email" required>
          {({ id }) => (
            <Input
              id={id}
              type="email"
              required
              placeholder="billing@company.com"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Country">
            {({ id }) => <Input id={id} type="text" value={country} onChange={(e) => setCountry(e.target.value)} />}
          </Field>
          <Field label="City">
            {({ id }) => <Input id={id} type="text" value={city} onChange={(e) => setCity(e.target.value)} />}
          </Field>
        </div>
      </form>
    </Modal>
  );
};
