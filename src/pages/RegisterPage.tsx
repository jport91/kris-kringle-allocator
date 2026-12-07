import { useEffect, useState, type FormEvent } from 'react';
import { Gift, Lock, RotateCcw } from 'lucide-react';
import { validateParticipant, LIMITS } from '@shared/validation.ts';
import { api } from '@/lib/api';
import { formatEventDate } from '@/lib/format';
import { ApiError, type FieldErrors, type PublicEvent, type RegistrationState } from '@/lib/types';
import { GiftTag, HollyMark, OrganiserNote } from '@/components/festive';
import { Button, Card, Field, Notice, Spinner, TextArea, TextInput } from '@/components/ui';

const EMPTY_FORM = { full_name: '', email: '', preferences: '', avoid: '', website: '' };

export function RegisterPage() {
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [registered, setRegistered] = useState<{ full_name: string; email: string } | null>(null);
  const [closedReason, setClosedReason] = useState<RegistrationState | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getPublicEvent()
      .then((e) => {
        if (cancelled) return;
        setEvent(e);
        document.title = `${e.event_name} | Kris Kringle sign-up`;
      })
      .catch((err) => !cancelled && setLoadError(err instanceof Error ? err.message : 'Could not load the event.'));
    return () => {
      cancelled = true;
    };
  }, []);

  function update(field: keyof typeof EMPTY_FORM, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field as keyof FieldErrors]) setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const check = validateParticipant(form);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.register({ ...check.value, website: form.website });
      switch (result.status) {
        case 'ok':
          setRegistered({ full_name: result.full_name, email: result.email });
          setForm(EMPTY_FORM);
          break;
        case 'duplicate':
          setErrors({ email: 'This email address is already registered. You only need to sign up once.' });
          break;
        case 'invalid':
          setErrors(result.errors);
          break;
        case 'closed':
          setClosedReason(result.reason);
          break;
        case 'rate_limited':
          setFormError('Too many sign-ups from your network in the last few minutes. Wait a little and try again.');
          break;
      }
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const state = closedReason ?? event?.registration_state;

  return (
    <div className="min-h-dvh overflow-x-clip bg-parchment">
      <header className="mx-auto flex max-w-6xl items-center gap-2.5 px-5 pt-6 sm:px-8">
        <HollyMark className="h-6 w-8" />
        <span className="font-display text-lg text-spruce-900">Kris Kringle</span>
      </header>

      <main className="mx-auto max-w-6xl px-5 pt-4 pb-16 sm:px-8 lg:pt-10">
        {loadError && (
          <Card className="mx-auto mt-10 max-w-lg p-8">
            <h1 className="font-display text-2xl text-spruce-900">This page couldn't load</h1>
            <p className="mt-2 text-moss">{loadError}</p>
            <Button className="mt-6" icon={<RotateCcw className="size-4" />} onClick={() => window.location.reload()}>
              Try again
            </Button>
          </Card>
        )}

        {!event && !loadError && (
          <div className="flex min-h-[50dvh] items-center justify-center">
            <Spinner className="size-7" />
          </div>
        )}

        {event && (
          <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-16">
            <div className="space-y-8 lg:sticky lg:top-8">
              <GiftTag event={event} swing={Boolean(registered)} />
              {event.organiser_message && <OrganiserNote message={event.organiser_message} />}
            </div>

            <div className="lg:pt-14">
              {registered ? (
                <Confirmation
                  name={registered.full_name}
                  email={registered.email}
                  exchangeDate={event.exchange_date}
                  onAnother={() => setRegistered(null)}
                />
              ) : state && state !== 'open' ? (
                <ClosedCard reason={state} closeDate={event.registration_close_date} />
              ) : (
                <Card className="p-6 sm:p-9">
                  <h2 className="font-display text-[1.75rem] leading-tight text-spruce-900">Join the draw</h2>
                  <p className="mt-2 max-w-[52ch] text-[15px] leading-relaxed text-moss">
                    Tell your Kris Kringle what you'd enjoy. Once the draw is made you'll get an email with the person
                    you're buying for.
                  </p>

                  <form className="mt-7 space-y-5" onSubmit={submit} noValidate>
                    <div className="grid gap-5 sm:grid-cols-2">
                      <Field label="Full name" error={errors.full_name}>
                        {(p) => (
                          <TextInput
                            {...p}
                            autoComplete="name"
                            maxLength={LIMITS.nameMax}
                            value={form.full_name}
                            onChange={(e) => update('full_name', e.target.value)}
                          />
                        )}
                      </Field>
                      <Field label="Work email" error={errors.email}>
                        {(p) => (
                          <TextInput
                            {...p}
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            maxLength={LIMITS.emailMax}
                            value={form.email}
                            onChange={(e) => update('email', e.target.value)}
                          />
                        )}
                      </Field>
                    </div>

                    <Field
                      label="Gift preferences and interests"
                      hint="A few ideas help a lot. For example: coffee, dark chocolate, golf accessories."
                      error={errors.preferences}
                    >
                      {(p) => (
                        <TextArea
                          {...p}
                          rows={4}
                          maxLength={LIMITS.preferencesMax}
                          value={form.preferences}
                          onChange={(e) => update('preferences', e.target.value)}
                        />
                      )}
                    </Field>

                    <Field
                      label="Gifts or items to avoid"
                      optional
                      hint="Allergies, dislikes, or things you already have plenty of."
                      error={errors.avoid}
                    >
                      {(p) => (
                        <TextArea
                          {...p}
                          rows={2}
                          maxLength={LIMITS.avoidMax}
                          value={form.avoid}
                          onChange={(e) => update('avoid', e.target.value)}
                        />
                      )}
                    </Field>

                    {/* Honeypot for bots: hidden from people and screen readers */}
                    <div className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden>
                      <label>
                        Website
                        <input
                          tabIndex={-1}
                          autoComplete="off"
                          value={form.website}
                          onChange={(e) => update('website', e.target.value)}
                        />
                      </label>
                    </div>

                    {formError && <Notice tone="error">{formError}</Notice>}

                    <Button type="submit" variant="red" size="lg" loading={submitting} className="w-full">
                      Count me in
                    </Button>
                    <p className="flex items-start gap-2 text-[13px] leading-relaxed text-moss">
                      <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      Only the organiser can see the sign-up list. Your Kris Kringle receives your name and gift notes,
                      never your email address.
                    </p>
                  </form>
                </Card>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function Confirmation({
  name,
  email,
  exchangeDate,
  onAnother,
}: {
  name: string;
  email: string;
  exchangeDate: string | null;
  onAnother: () => void;
}) {
  const first = name.split(' ')[0];
  return (
    <Card className="animate-rise p-7 sm:p-10" >
      <span className="inline-flex size-12 items-center justify-center rounded-full bg-gilt-100 text-gilt-700 ring-1 ring-gilt-300">
        <Gift className="size-6" aria-hidden />
      </span>
      <h2 className="mt-5 font-display text-[1.9rem] leading-tight text-spruce-900" role="status">
        Thanks, {first}. You're in the draw.
      </h2>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-moss">
        When the organiser makes the draw, we'll email <strong className="font-semibold text-ink">{email}</strong> with
        the name of the person you're buying for and their gift ideas.
        {exchangeDate && <> Gifts are exchanged on {formatEventDate(exchangeDate)}.</>}
      </p>
      <p className="mt-4 text-[15px] font-semibold text-holly-700">Remember to keep your recipient a secret.</p>
      <Button variant="ghost" size="sm" className="mt-6 -ml-3" onClick={onAnother}>
        Register another person
      </Button>
    </Card>
  );
}

function ClosedCard({ reason, closeDate }: { reason: RegistrationState; closeDate: string | null }) {
  const body =
    reason === 'closed_draw'
      ? 'The draw has been made. If you signed up, your recipient is on its way to your inbox.'
      : reason === 'closed_date'
        ? `Sign-ups closed at the end of ${formatEventDate(closeDate)}.`
        : 'The organiser has closed sign-ups for now.';
  return (
    <Card className="p-7 sm:p-10">
      <span className="inline-flex size-12 items-center justify-center rounded-full bg-spruce-50 text-spruce-800 ring-1 ring-spruce-200">
        <Lock className="size-5" aria-hidden />
      </span>
      <h2 className="mt-5 font-display text-[1.9rem] leading-tight text-spruce-900">Registrations are closed</h2>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-moss">{body}</p>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-moss">
        Missed out? Contact the organiser and they can add you, as long as the draw hasn't gone out yet.
      </p>
    </Card>
  );
}
