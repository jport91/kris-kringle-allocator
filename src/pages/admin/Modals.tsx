import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, Download, Mail } from 'lucide-react';
import { LIMITS, validateParticipant } from '@shared/validation.ts';
import { api } from '@/lib/api';
import { ApiError, type EmailPreview, type FieldErrors, type NotificationStatus, type Participant, type ParticipantInput } from '@/lib/types';
import { Button, Field, Modal, Notice, Spinner, StatusBadge, TextArea, TextInput, copyText } from '@/components/ui';
import type { DrawStats } from './Dashboard';

/* ---------- Generic confirmation ---------- */

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  tone,
  loading,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone: 'red' | 'green' | 'danger';
  loading?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      dismissible={!loading}
      description={description}
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button variant={tone === 'danger' ? 'red' : tone} loading={loading} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

/* ---------- Add / edit participant ---------- */

const EMPTY = { full_name: '', email: '', preferences: '', avoid: '' };

export function ParticipantModal({
  open,
  participant,
  stats,
  onClose,
  onSave,
}: {
  open: boolean;
  participant?: Participant;
  stats: DrawStats;
  onClose: () => void;
  onSave: (input: ParticipantInput, id?: string) => Promise<void>;
}) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      participant
        ? { full_name: participant.full_name, email: participant.email, preferences: participant.preferences, avoid: participant.avoid ?? '' }
        : EMPTY,
    );
    setErrors({});
    setFormError(null);
  }, [open, participant]);

  function set(key: keyof typeof EMPTY, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const check = validateParticipant(form);
    if (!check.ok) return setErrors(check.errors);
    setSaving(true);
    setFormError(null);
    try {
      await onSave(check.value, participant?.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_EMAIL') setErrors({ email: err.message });
      else setFormError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const editing = Boolean(participant);

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!saving}
      title={editing ? 'Edit participant' : 'Add participant'}
      description={editing ? undefined : 'Add someone directly. This works even when registrations are closed.'}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="green" type="submit" form="participant-form" loading={saving}>
            {editing ? 'Save changes' : 'Add participant'}
          </Button>
        </>
      }
    >
      <form id="participant-form" className="space-y-4" onSubmit={submit} noValidate>
        {!editing && stats.drawExists && !stats.locked && (
          <Notice tone="warning">Adding someone clears the current draw. You'll need to generate it again.</Notice>
        )}
        {editing && stats.locked && (
          <Notice tone="warning">
            Emails have already gone out. Changes here don't update emails already sent, so resend if their giver needs
            the new details.
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={errors.full_name}>
            {(p) => <TextInput {...p} value={form.full_name} maxLength={LIMITS.nameMax} onChange={(e) => set('full_name', e.target.value)} />}
          </Field>
          <Field label="Email" error={errors.email}>
            {(p) => <TextInput {...p} type="email" value={form.email} maxLength={LIMITS.emailMax} onChange={(e) => set('email', e.target.value)} />}
          </Field>
        </div>
        <Field label="Gift preferences and interests" error={errors.preferences}>
          {(p) => <TextArea {...p} rows={3} value={form.preferences} maxLength={LIMITS.preferencesMax} onChange={(e) => set('preferences', e.target.value)} />}
        </Field>
        <Field label="Gifts or items to avoid" optional error={errors.avoid}>
          {(p) => <TextArea {...p} rows={2} value={form.avoid} maxLength={LIMITS.avoidMax} onChange={(e) => set('avoid', e.target.value)} />}
        </Field>
        {formError && <Notice tone="error">{formError}</Notice>}
      </form>
    </Modal>
  );
}

/* ---------- Manual copy-email backup ---------- */

export function CopyEmailModal({
  open,
  participant,
  status,
  locked,
  onClose,
  onMarkSent,
}: {
  open: boolean;
  participant?: Participant;
  status?: NotificationStatus;
  locked: boolean;
  onClose: () => void;
  onMarkSent: (p: Participant) => Promise<void>;
}) {
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);

  useEffect(() => {
    if (!open || !participant) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    setCopied(null);
    api
      .previewEmail(participant.id)
      .then((p) => !cancelled && setPreview(p))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Could not load the email.'));
    return () => {
      cancelled = true;
    };
  }, [open, participant]);

  async function copy(key: string, text: string) {
    if (await copyText(text)) {
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    }
  }

  const mailto = preview
    ? `mailto:${encodeURIComponent(preview.to)}?subject=${encodeURIComponent(preview.subject)}&body=${encodeURIComponent(preview.text)}`
    : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Copy email"
      description={
        participant && (
          <span className="flex flex-wrap items-center gap-2">
            Backup option if {participant.full_name}'s email didn't arrive. Paste it into your own email app.
            {status && <StatusBadge status={status} />}
          </span>
        )
      }
      footer={
        preview &&
        participant && (
          <>
            {status !== 'sent' && (
              <Button
                loading={marking}
                icon={<Check className="size-4" />}
                onClick={async () => {
                  setMarking(true);
                  try {
                    await onMarkSent(participant);
                  } finally {
                    setMarking(false);
                  }
                }}
                title={locked ? undefined : 'Marking as sent locks the draw'}
              >
                Mark as sent
              </Button>
            )}
            <a
              href={mailto}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-spruce-800 px-4 text-sm font-semibold text-white hover:bg-spruce-700"
            >
              <Mail className="size-4" aria-hidden />
              Open in email app
            </a>
          </>
        )
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!preview && !error && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      )}
      {preview && (
        <div className="space-y-4">
          <CopyRow label="To" value={preview.to} copied={copied === 'to'} onCopy={() => copy('to', preview.to)} />
          <CopyRow label="Subject" value={preview.subject} copied={copied === 'subject'} onCopy={() => copy('subject', preview.subject)} />
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-sm font-semibold text-spruce-900">Message</span>
              <Button size="sm" icon={copied === 'body' ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => copy('body', preview.text)}>
                {copied === 'body' ? 'Copied' : 'Copy message'}
              </Button>
            </div>
            <pre className="max-h-72 overflow-auto rounded-xl bg-parchment px-4 py-3.5 font-sans text-[14px] leading-relaxed whitespace-pre-wrap text-ink ring-1 ring-spruce-800/10">
              {preview.text}
            </pre>
          </div>
          {!locked && (
            <p className="text-[13px] text-moss">Marking this email as sent locks the draw, the same as sending it.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function CopyRow({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-semibold text-spruce-900">{label}</span>
      <div className="flex gap-2">
        <input readOnly value={value} className="input flex-1 bg-parchment" aria-label={label} onFocus={(e) => e.currentTarget.select()} />
        <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

/* ---------- Annual reset ---------- */

export function ResetModal({
  open,
  participantCount,
  onClose,
  onExport,
  onConfirm,
}: {
  open: boolean;
  participantCount: number;
  onClose: () => void;
  onExport: () => void;
  onConfirm: (confirmation: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setError(null);
    }
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!working}
      size="md"
      title="Start a new event?"
      description="This permanently deletes the current event's data. It can't be undone."
      footer={
        <>
          <Button onClick={onClose} disabled={working}>
            Cancel
          </Button>
          <Button
            variant="red"
            loading={working}
            disabled={text !== 'RESET'}
            onClick={async () => {
              setWorking(true);
              setError(null);
              try {
                await onConfirm(text);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Reset failed.');
              } finally {
                setWorking(false);
              }
            }}
          >
            Delete everything and start again
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm leading-relaxed">
        <ul className="list-disc space-y-1 pl-5 text-ink">
          <li>All {participantCount} participants and their gift preferences</li>
          <li>The draw and every allocation</li>
          <li>All email statuses</li>
        </ul>
        <p className="text-moss">
          The event name, budget and message are kept so you can update them. Dates are cleared and registrations reopen.
        </p>
        {participantCount > 0 && (
          <Button size="sm" icon={<Download className="size-4" />} onClick={onExport}>
            Export CSV first
          </Button>
        )}
        <Field label="Type RESET to confirm">
          {(p) => (
            <TextInput {...p} value={text} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value.toUpperCase() === 'RESET' ? 'RESET' : e.target.value)} />
          )}
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
