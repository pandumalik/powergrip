import React, { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { errorMessage } from '@/services/api';
import type { AuthUser } from '@/types';
import { Alert, Avatar, Button, Field, Input, Modal } from '@/components/ui';

const PICTURE_PX = 192;

/** Crops to a centered square and shrinks it, so any photo is small enough to store. */
async function toPicture(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PICTURE_PX;
  const ctx = canvas.getContext('2d')!;
  // JPEG has no transparency; without this, see-through areas turn black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, PICTURE_PX, PICTURE_PX);
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, PICTURE_PX, PICTURE_PX);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

export const ProfileModal: React.FC<{ user: AuthUser; onClose: () => void }> = ({ user, onClose }) => {
  const { updateProfile } = useAuth();
  const [firstName, setFirstName] = useState(user.firstName);
  const [lastName, setLastName] = useState(user.lastName);
  const [avatar, setAvatar] = useState(user.avatar);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pickPicture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      setAvatar(await toPicture(file));
    } catch {
      setError('This file could not be opened as a picture. Try a JPG or PNG.');
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateProfile({ firstName, lastName, ...(avatar !== user.avatar && { avatar: avatar || null }) });
      onClose();
    } catch (err) {
      setError(errorMessage(err, 'Could not save your profile'));
      setSaving(false);
    }
  };

  const fromKeycloak = (field: string) => user.directoryFields.includes(field);

  const details = [
    ['Email', user.email],
    ['Role', user.role],
    ['Job title', user.jobTitle],
    ['Department', user.department || 'Not set'],
    ['Manager', user.manager || 'No manager'],
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title="My profile"
      busy={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="profile-form" variant="primary" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <form id="profile-form" onSubmit={save} className="space-y-5">
        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex items-center gap-4">
          <Avatar name={`${firstName} ${lastName}`} src={avatar || null} size="lg" />
          <div className="flex flex-wrap gap-2">
            <input ref={fileRef} type="file" accept="image/*" aria-label="Picture file" className="hidden" onChange={pickPicture} />
            <Button size="sm" icon={ImagePlus} onClick={() => fileRef.current?.click()}>
              {avatar ? 'Change picture' : 'Add picture'}
            </Button>
            {avatar && (
              <Button size="sm" variant="danger-ghost" icon={Trash2} onClick={() => setAvatar('')}>
                Remove
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="First name" required>
            {({ id }) => (
              <Input
                id={id}
                data-autofocus
                required
                disabled={fromKeycloak('firstName')}
                maxLength={100}
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            )}
          </Field>
          <Field label="Last name">
            {({ id }) => (
              <Input
                id={id}
                disabled={fromKeycloak('lastName')}
                maxLength={100}
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            )}
          </Field>
        </div>
        {(fromKeycloak('firstName') || fromKeycloak('lastName')) && (
          <p className="text-xs text-fg-subtle">Your name comes from Keycloak and can only be changed there.</p>
        )}

        <div className="pt-4 border-t border-line space-y-3">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
            {details.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-fg-subtle">{label}</dt>
                <dd className="text-sm text-fg break-words">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-fg-subtle">Only an Admin can change these.</p>
        </div>
      </form>
    </Modal>
  );
};
