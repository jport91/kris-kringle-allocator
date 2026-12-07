import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarDays, RotateCcw } from 'lucide-react';
import { TIMEZONES } from '@/lib/format';
import type { EventSettings, SettingsInput } from '@/lib/types';
import { Button, Card, Field, Notice, TextArea, TextInput } from '@/components/ui';

function toForm(s: EventSettings) {
  return {
    event_name: s.event_name,
    budget_amount: String(s.budget_amount),
    registration_close_date: s.registration_close_date ?? '',
    exchange_date: s.exchange_date ?? '',
    organiser_message: s.organiser_message ?? '',
    timezone: s.timezone,
  };
}

function differs(a: ReturnType<typeof toForm>, b: ReturnType<typeof toForm>) {
  return (Object.keys(a) as (keyof typeof a)[]).some((k) => a[k] !== b[k]);
}

export function SettingsCard({
  settings,
  busy,
  onSave,
}: {
  settings: EventSettings;
  busy: boolean;
  onSave: (input: SettingsInput) => Promise<unknown>;
}) {
  const [form, setForm] = useState(() => toForm(settings));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const saved = toForm(settings);
  const dirty = differs(saved, form);

  // When the saved settings change (after Save, a reset, or another tab), refresh the form
  // unless the organiser is part-way through editing it.
  const previous = useRef({ form: saved, updatedAt: settings.updated_at });
  const justSubmitted = useRef(false);
  useEffect(() => {
    const persisted = settings.updated_at !== previous.current.updatedAt;
    const untouched = previous.current.form;
    setForm((current) => ((justSubmitted.current && persisted) || !differs(untouched, current) ? toForm(settings) : current));
    if (persisted) justSubmitted.current = false;
    previous.current = { form: toForm(settings), updatedAt: settings.updated_at };
  }, [settings]);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    const name = form.event_name.trim();
    const budget = Number(form.budget_amount);
    if (!name) next.event_name = 'Give the event a name.';
    else if (name.length > 120) next.event_name = 'Keep the name under 120 characters.';
    if (form.budget_amount.trim() === '' || !Number.isFinite(budget) || budget < 0 || budget > 100000)
      next.budget_amount = 'Enter an amount, like 25.';
    if (form.organiser_message.length > 2000) next.organiser_message = 'Keep the message under 2,000 characters.';
    if (form.registration_close_date && form.exchange_date && form.exchange_date < form.registration_close_date)
      next.exchange_date = 'The exchange should be on or after the closing date.';
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    justSubmitted.current = true;
    void onSave({
      event_name: name,
      budget_amount: Math.round(budget * 100) / 100,
      registration_close_date: form.registration_close_date || null,
      exchange_date: form.exchange_date || null,
      organiser_message: form.organiser_message.trim() || null,
      timezone: form.timezone,
    }).finally(() => {
      justSubmitted.current = false;
    });
  }

  const zones = TIMEZONES.includes(form.timezone) ? TIMEZONES : [form.timezone, ...TIMEZONES];

  return (
    <Card>
      <form onSubmit={submit} noValidate>
        <div className="border-b border-spruce-800/8 px-5 pt-5 pb-4 sm:px-6">
          <h2 className="flex items-center gap-2 font-display text-xl text-spruce-900">
            <CalendarDays className="size-5 text-gilt-600" aria-hidden />
            Event details
          </h2>
          <p className="mt-0.5 text-[13px] text-moss">Shown on the sign-up page and in every email.</p>
        </div>
        <div className="space-y-4 px-5 py-5 sm:px-6">
          {!settings.registration_close_date && !settings.exchange_date && (
            <Notice tone="warning">Set the closing and exchange dates so staff know the timeline.</Notice>
          )}
          <Field label="Event name" error={errors.event_name}>
            {(p) => <TextInput {...p} value={form.event_name} maxLength={120} onChange={(e) => set('event_name', e.target.value)} />}
          </Field>
          <Field label="Gift budget" error={errors.budget_amount}>
            {(p) => (
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-moss">$</span>
                <TextInput
                  {...p}
                  inputMode="decimal"
                  className="pl-7"
                  value={form.budget_amount}
                  onChange={(e) => set('budget_amount', e.target.value.replace(/[^0-9.]/g, ''))}
                />
              </div>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Registrations close" hint="End of this day" error={errors.registration_close_date}>
              {(p) => (
                <TextInput {...p} type="date" value={form.registration_close_date} onChange={(e) => set('registration_close_date', e.target.value)} />
              )}
            </Field>
            <Field label="Gift exchange" error={errors.exchange_date}>
              {(p) => <TextInput {...p} type="date" value={form.exchange_date} onChange={(e) => set('exchange_date', e.target.value)} />}
            </Field>
          </div>
          <Field label="Message from the organiser" optional error={errors.organiser_message}>
            {(p) => (
              <TextArea
                {...p}
                rows={3}
                maxLength={2000}
                placeholder="Wrapped gifts under the tree in the break room by 9am, please."
                value={form.organiser_message}
                onChange={(e) => set('organiser_message', e.target.value)}
              />
            )}
          </Field>
          <Field label="Time zone" hint="Used for the closing time and dates on this dashboard.">
            {(p) => (
              <select {...p} className="input" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace('_', ' ')}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-spruce-800/8 bg-parchment/50 px-5 py-3.5 sm:px-6">
          {dirty && (
            <Button variant="ghost" size="sm" onClick={() => setForm(toForm(settings))} disabled={busy}>
              Discard
            </Button>
          )}
          <Button type="submit" variant="green" loading={busy} disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function NewEventCard({ onStart }: { onStart: () => void }) {
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="font-display text-lg text-spruce-900">Start a new event</h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-moss">
        For next year: clears every participant, the draw and all email statuses. Event details are kept for you to update.
      </p>
      <Button variant="danger" size="sm" className="mt-4" icon={<RotateCcw className="size-4" />} onClick={onStart}>
        Start a new event
      </Button>
    </Card>
  );
}
