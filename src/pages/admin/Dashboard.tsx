import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { downloadCsv, participantsToCsv } from '@/lib/csv';
import { signupUrl as signupLink } from '@/lib/paths';
import { ApiError, type DashboardData, type Participant, type SendMode, type SettingsInput } from '@/lib/types';
import { Button, Card, Notice, Spinner, copyText, useToast } from '@/components/ui';
import { DrawPanel, MetricTiles, TopBar } from './DashboardParts';
import { ParticipantsCard } from './ParticipantsCard';
import { NewEventCard, SettingsCard } from './SettingsCard';
import { ConfirmModal, CopyEmailModal, ParticipantModal, ResetModal } from './Modals';

type ModalState =
  | null
  | { type: 'participant'; participant?: Participant }
  | { type: 'delete'; participant: Participant }
  | { type: 'draw'; regenerate: boolean }
  | { type: 'send'; mode: Exclude<SendMode, 'one'>; count: number }
  | { type: 'sendOne'; participant: Participant }
  | { type: 'reveal' }
  | { type: 'copyEmail'; participant: Participant }
  | { type: 'reset' };

export interface DrawStats {
  drawExists: boolean;
  locked: boolean;
  allocated: number;
  sent: number;
  failed: number;
  notSent: number;
  sending: number;
}

function errorMessage(err: unknown): string {
  return err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong. Try again.';
}

export function Dashboard({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string> | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [sendProgress, setSendProgress] = useState<{ done: number; total: number } | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const loading = useRef(false);

  const reload = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const next = await api.loadDashboard();
      setData(next);
      setLoadError(null);
      if (!next.settings.draw_generated_at) setRevealed(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    void reload();
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  const stats: DrawStats = useMemo(() => {
    const notes = Object.values(data?.notifications ?? {});
    return {
      drawExists: Boolean(data?.settings.draw_generated_at) && notes.length > 0,
      locked: Boolean(data?.settings.draw_locked),
      allocated: notes.length,
      sent: notes.filter((n) => n.notification_status === 'sent').length,
      failed: notes.filter((n) => n.notification_status === 'failed').length,
      notSent: notes.filter((n) => n.notification_status === 'not_sent').length,
      sending: notes.filter((n) => n.notification_status === 'sending').length,
    };
  }, [data]);

  async function run<T>(key: string, action: () => Promise<T>, success?: string | ((result: T) => string)) {
    setBusy(key);
    try {
      const result = await action();
      if (success) toast.success(typeof success === 'function' ? success(result) : success);
      await reload();
      return result;
    } catch (err) {
      toast.error(errorMessage(err));
      await reload();
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function sendEmails(mode: Exclude<SendMode, 'one'>, total: number) {
    setModal(null);
    setBusy('send');
    setSendProgress({ done: 0, total });
    let sent = 0;
    let failed = 0;
    try {
      // The server sends in small batches so a big list never hits a function timeout.
      let retryBefore: string | undefined;
      for (let round = 0; round < 500; round++) {
        const result = await api.sendEmails({ mode, retryBefore });
        retryBefore = result.retry_before;
        sent += result.sent;
        failed += result.failed;
        setSendProgress({ done: sent + failed, total: Math.max(total, sent + failed + result.remaining) });
        await reload();
        if (result.remaining === 0 || result.sent + result.failed === 0) break;
      }
      if (failed === 0) toast.success(`Sent ${sent} ${sent === 1 ? 'email' : 'emails'}.`);
      else toast.error(`Sent ${sent}, but ${failed} failed. Check the red rows, then retry.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSendProgress(null);
      setBusy(null);
      await reload();
    }
  }

  if (!data) {
    return (
      <div className="min-h-dvh bg-parchment">
        <TopBar email={email} eventName="" onSignOut={onSignOut} />
        <div className="flex min-h-[60dvh] items-center justify-center px-5">
          {loadError ? (
            <Card className="w-full max-w-md p-7">
              <Notice tone="error">{loadError}</Notice>
              <Button className="mt-5" icon={<RotateCcw className="size-4" />} onClick={() => void reload()}>
                Try again
              </Button>
            </Card>
          ) : (
            <Spinner className="size-7" />
          )}
        </div>
      </div>
    );
  }

  const { settings, participants, notifications, registrationState } = data;
  const nameById = Object.fromEntries(participants.map((p) => [p.id, p.full_name]));
  const signupUrl = signupLink();

  return (
    <div className="min-h-dvh bg-parchment pb-16">
      <TopBar
        email={email}
        eventName={settings.event_name}
        onSignOut={onSignOut}
        onCopyLink={async () => {
          if (await copyText(signupUrl)) toast.success('Sign-up link copied. Paste it into an email or chat to staff.');
          else toast.error(`Copy failed. The link is ${signupUrl}`);
        }}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8">
        {loadError && <Notice tone="error">Couldn't refresh: {loadError}</Notice>}

        <MetricTiles
          participantCount={participants.length}
          selfCount={participants.filter((p) => p.source === 'self').length}
          registrationState={registrationState}
          settings={settings}
          stats={stats}
          busy={busy === 'registration'}
          onToggleRegistration={() =>
            run(
              'registration',
              () => api.setRegistrationOpen(!settings.registration_open),
              settings.registration_open ? 'Registrations closed.' : 'Registrations opened.',
            )
          }
        />

        <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <DrawPanel
              participantCount={participants.length}
              settings={settings}
              stats={stats}
              revealed={Boolean(revealed)}
              busy={busy}
              sendProgress={sendProgress}
              onGenerate={() => setModal({ type: 'draw', regenerate: stats.drawExists })}
              onSend={(mode) =>
                setModal({ type: 'send', mode, count: mode === 'failed' ? stats.failed : stats.notSent })
              }
              onToggleReveal={() => (revealed ? setRevealed(null) : setModal({ type: 'reveal' }))}
            />

            <ParticipantsCard
              participants={participants}
              notifications={notifications}
              revealed={revealed}
              nameById={nameById}
              stats={stats}
              timeZone={settings.timezone}
              search={search}
              onSearch={setSearch}
              busy={busy}
              signupUrl={signupUrl}
              onCopyLink={async () => {
                if (await copyText(signupUrl)) toast.success('Sign-up link copied.');
              }}
              onAdd={() => setModal({ type: 'participant' })}
              onEdit={(participant) => setModal({ type: 'participant', participant })}
              onDelete={(participant) => setModal({ type: 'delete', participant })}
              onSendOne={(participant) => setModal({ type: 'sendOne', participant })}
              onCopyEmail={(participant) => setModal({ type: 'copyEmail', participant })}
              onExport={() => {
                const csv = participantsToCsv(participants, notifications, settings.timezone);
                const stamp = new Date().toISOString().slice(0, 10);
                downloadCsv(`kris-kringle-participants-${stamp}.csv`, csv);
                toast.success(`Exported ${participants.length} participants.`);
              }}
            />
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] 2xl:sticky 2xl:top-6 2xl:grid-cols-1">
            <SettingsCard
              settings={settings}
              busy={busy === 'settings'}
              onSave={(input: SettingsInput) => run('settings', () => api.updateSettings(input), 'Event details saved.')}
            />
            <NewEventCard onStart={() => setModal({ type: 'reset' })} />
          </div>
        </div>
      </main>

      {/* ---------- Modals ---------- */}

      <ParticipantModal
        open={modal?.type === 'participant'}
        participant={modal?.type === 'participant' ? modal.participant : undefined}
        stats={stats}
        onClose={() => setModal(null)}
        onSave={async (input, id) => {
          if (id) await api.updateParticipant(id, input);
          else await api.addParticipant(input);
          setModal(null);
          toast.success(id ? 'Participant updated.' : `${input.full_name} added.`);
          await reload();
        }}
      />

      <ConfirmModal
        open={modal?.type === 'delete'}
        title="Remove participant?"
        description={
          modal?.type === 'delete' && (
            <>
              <strong className="text-ink">{modal.participant.full_name}</strong> will be removed from the event.
              {stats.drawExists && ' The current draw will be cleared and you will need to generate it again.'}
            </>
          )
        }
        confirmLabel="Remove participant"
        tone="danger"
        loading={busy === 'delete'}
        onClose={() => setModal(null)}
        onConfirm={async () => {
          if (modal?.type !== 'delete') return;
          const { participant } = modal;
          await run('delete', () => api.deleteParticipant(participant.id), `${participant.full_name} removed.`);
          setModal(null);
        }}
      />

      <ConfirmModal
        open={modal?.type === 'draw'}
        title={modal?.type === 'draw' && modal.regenerate ? 'Replace the current draw?' : 'Generate the draw?'}
        description={
          modal?.type === 'draw' && modal.regenerate
            ? `Everyone gets a new random recipient. The old draw is discarded. No emails have gone out yet, so nobody will notice.`
            : `All ${participants.length} participants will be given one secret recipient. Nobody can draw themselves. Registrations close when the draw is made.`
        }
        confirmLabel={modal?.type === 'draw' && modal.regenerate ? 'Regenerate draw' : 'Generate Kris Kringle Draw'}
        tone="red"
        loading={busy === 'draw'}
        onClose={() => setModal(null)}
        onConfirm={async () => {
          await run('draw', () => api.generateDraw(), (r) => `Draw generated for ${r.count} people.`);
          setRevealed(null);
          setModal(null);
        }}
      />

      <ConfirmModal
        open={modal?.type === 'send'}
        title={modal?.type === 'send' && modal.mode === 'failed' ? 'Retry failed emails?' : 'Send Kris Kringle emails?'}
        description={
          modal?.type === 'send' && (
            <>
              {modal.count} {modal.count === 1 ? 'person' : 'people'} will each get one email naming only their own
              recipient.
              {!stats.locked && (
                <>
                  {' '}
                  <strong className="text-ink">Sending locks the draw</strong>, so it can't be regenerated afterwards.
                </>
              )}
            </>
          )
        }
        confirmLabel={modal?.type === 'send' && modal.mode === 'failed' ? 'Retry failed emails' : 'Send Kris Kringle Emails'}
        tone="green"
        onClose={() => setModal(null)}
        onConfirm={() => (modal?.type === 'send' ? sendEmails(modal.mode, modal.count) : undefined)}
      />

      <ConfirmModal
        open={modal?.type === 'sendOne'}
        title="Send this email?"
        description={
          modal?.type === 'sendOne' && (
            <>
              {modal.participant.full_name} gets their recipient's details at {modal.participant.email}. Their
              recipient stays the same.
              {!stats.locked && ' Sending locks the draw, so it can’t be regenerated afterwards.'}
            </>
          )
        }
        confirmLabel="Send email"
        tone="green"
        loading={busy === 'sendOne'}
        onClose={() => setModal(null)}
        onConfirm={async () => {
          if (modal?.type !== 'sendOne') return;
          const { participant } = modal;
          await run(
            'sendOne',
            async () => {
              const result = await api.sendEmails({ mode: 'one', participantId: participant.id });
              if (result.failed > 0) throw new ApiError(`Email to ${participant.full_name} failed: ${result.results[0]?.error ?? 'unknown error'}`);
              if (result.sent === 0) throw new ApiError('That email is already being sent. Refresh in a moment.');
              return result;
            },
            `Email sent to ${participant.full_name}.`,
          );
          setModal(null);
        }}
      />

      <ConfirmModal
        open={modal?.type === 'reveal'}
        title="Reveal allocations?"
        description="This shows who is buying for whom. If you're in the draw yourself, it will also show who has you. You can hide it again at any time."
        confirmLabel="Reveal allocations"
        tone="green"
        loading={busy === 'reveal'}
        onClose={() => setModal(null)}
        onConfirm={async () => {
          setBusy('reveal');
          try {
            setRevealed(await api.revealAllocations());
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(null);
            setModal(null);
          }
        }}
      />

      <CopyEmailModal
        open={modal?.type === 'copyEmail'}
        participant={modal?.type === 'copyEmail' ? modal.participant : undefined}
        status={modal?.type === 'copyEmail' ? notifications[modal.participant.id]?.notification_status : undefined}
        locked={stats.locked}
        onClose={() => setModal(null)}
        onMarkSent={async (participant) => {
          await run('markSent', () => api.markSentManually(participant.id), `${participant.full_name} marked as sent.`);
          setModal(null);
        }}
      />

      <ResetModal
        open={modal?.type === 'reset'}
        participantCount={participants.length}
        onClose={() => setModal(null)}
        onExport={() => {
          downloadCsv(
            `kris-kringle-participants-${new Date().toISOString().slice(0, 10)}.csv`,
            participantsToCsv(participants, notifications, settings.timezone),
          );
        }}
        onConfirm={async (confirmation) => {
          await api.resetEvent(confirmation);
          setRevealed(null);
          setModal(null);
          toast.success('All participant data cleared. Update the event details for the new event.');
          await reload();
        }}
      />
    </div>
  );
}
