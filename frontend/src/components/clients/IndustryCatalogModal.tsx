import React, { useState } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { Button, EmptyState, IconButton, Input, Modal } from '@/components/ui';
import { FormErrorBanner } from './FormErrorBanner';

interface IndustryCatalogModalProps {
  industries: string[];
  error: string | null;
  onAdd: (name: string) => Promise<boolean>;
  onDelete: (name: string) => void;
  onClose: () => void;
}

/** Industry Catalog Manager Modal (MISC table, key INDUSTRIES). */
export const IndustryCatalogModal: React.FC<IndustryCatalogModalProps> = ({
  industries,
  error,
  onAdd,
  onDelete,
  onClose,
}) => {
  const [newIndustryInput, setNewIndustryInput] = useState('');

  const handleCreateIndustry = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newIndustryInput.trim()) return;
    if (await onAdd(newIndustryInput.trim())) {
      setNewIndustryInput('');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      icon={Layers}
      title="Industries"
      description="Categories available when onboarding or editing a client."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="space-y-4">
        <FormErrorBanner message={error} />

        <form onSubmit={handleCreateIndustry} className="flex flex-col sm:flex-row gap-2">
          <label htmlFor="new-industry" className="sr-only">
            New industry name
          </label>
          <Input
            id="new-industry"
            type="text"
            placeholder="New industry name"
            value={newIndustryInput}
            onChange={(e) => setNewIndustryInput(e.target.value)}
            className="sm:flex-1"
          />
          <Button type="submit" variant="primary" icon={Plus} disabled={!newIndustryInput.trim()}>
            Add
          </Button>
        </form>

        {industries.length === 0 ? (
          <EmptyState icon={Layers} title="No industries yet" description="Add the first category above." className="py-8" />
        ) : (
          <ul className="rounded-lg border border-line divide-y divide-line max-h-72 overflow-y-auto">
            {industries.map((ind) => (
              <li key={ind} className="flex items-center justify-between gap-3 pl-3 pr-1 py-1">
                <span className="text-sm text-fg truncate min-w-0">{ind}</span>
                <IconButton icon={Trash2} label={`Delete ${ind}`} variant="danger-ghost" onClick={() => onDelete(ind)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
};
