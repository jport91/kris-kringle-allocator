import { Eye, EyeOff, ExternalLink, Link2, Lock, LogOut, RefreshCw, Send, Shuffle, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatTimestamp, registrationSummary } from '@/lib/format';
import type { EventSettings, RegistrationState, SendMode } from '@/lib/types';
import { HollyMark } from '@/components/festive';
import { SIGNUP_PATH } from '@/lib/paths';
import { Button, cx } from '@/components/ui';
import type { DrawStats } from './Dashboard';

export function TopBar({
  email,
  eventName,
  onSignOut,
  onCopyLink,
}: {
  email: string;
  eventName: string;
  onSignOut: () => void;
  onCopyLink?: () => void;
}) {
  return (
    <header className="bg-spruce-800 text-parchment">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-1 basis-[240px] items-center gap-3">
          <HollyMark className="h-7 w-9 shrink-0" />
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight">Kris Kringle organiser</p>
            {eventName && <p className="truncate text-[13px] text-gilt-300">{eventName}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onCopyLink && (
            <Button variant="onDark" size="sm" icon={<Link2 className="size-4" />} onClick={onCopyLink}>
              Copy sign-up link
            </Button>
          )}
          <a
            href={SIGNUP_PATH}
            target="_blank"
            rel="noreferrer"
            className="hidden h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-parchment/90 ring-1 ring-parchment/20 ring-inset hover:bg-white/8 sm:inline-flex"
          >
            <ExternalLink className="size-4" aria-hidden />
            Sign-up page
          </a>
          <Button variant="onDark" size="sm" icon={<LogOut className="size-4" />} onClick={onSignOut} title={`Signed in as ${email}`}>
            Sign out
          </Button>
        </div>
      </div>
      <div className="h-[3px] bg-linear-to-r from-gilt-500 via-gilt-300 to-gilt-500" />
    </header>
  );
}

function Tile({ label, value, detail, accent, children }: { label: string; value: ReactNode; detail: ReactNode; accent?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl bg-white p-4 shadow-card ring-1 ring-spruce-800/8 sm:p-5">
      <p className="text-[13px] font-medium text-moss">{label}</p>
      <p className={cx('mt-1.5 flex items-center gap-2 font-display text-[1.65rem] leading-none sm:text-[1.9rem]', accent ?? 'text-spruce-900')}>
        {value}
      </p>
      <p className="mt-2 text-[13px] leading-snug text-moss">{detail}</p>
      {children && <div className="mt-auto pt-3">{children}</div>}
    </div>
  );
}

export function MetricTiles({
  participantCount,
  selfCount,
  registrationState,
  settings,
  stats,
  busy,
  onToggleRegistration,
}: {
  participantCount: number;
  selfCount: number;
  registrationState: RegistrationState;
  settings: EventSettings;
  stats: DrawStats;
  busy: boolean;
  onToggleRegistration: () => void;
}) {
  const reg = registrationSummary(registrationState, settings.registration_close_date);
  const drawValue = stats.locked ? 'Locked' : stats.drawExists ? 'Ready' : 'Not made';
  const drawDetail = stats.locked
    ? 'Emails have gone out, so allocations can no longer change'
    : stats.drawExists
      ? `Generated ${formatTimestamp(settings.draw_generated_at, settings.timezone)}`
      : participantCount < 2
        ? 'Needs at least two participants'
        : 'Ready to generate when you are';
  const pct = stats.allocated ? Math.round((stats.sent / stats.allocated) * 100) : 0;

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <Tile
        label="Total participants"
        value={participantCount}
        detail={participantCount === 0 ? 'No sign-ups yet' : `${selfCount} signed up, ${participantCount - selfCount} added by you`}
      />
      <Tile
        label="Registration"
        value={
          <>
            <span className={cx('size-2.5 rounded-full', reg.open ? 'bg-[#2f8a50]' : 'bg-fog')} aria-hidden />
            {reg.open ? 'Open' : 'Closed'}
          </>
        }
        detail={reg.detail}
      >
        {registrationState !== 'closed_draw' && (
          <Button size="sm" variant="secondary" loading={busy} onClick={onToggleRegistration} className="w-full sm:w-auto">
            {settings.registration_open ? 'Close registrations' : 'Open registrations'}
          </Button>
        )}
      </Tile>
      <Tile
        label="Allocation"
        value={
          <>
            {stats.locked && <Lock className="size-5 text-gilt-600" aria-hidden />}
            {drawValue}
          </>
        }
        accent={stats.drawExists ? 'text-spruce-900' : 'text-moss'}
        detail={drawDetail}
      />
      <Tile
        label="Notifications sent"
        value={
          <>
            {stats.sent}
            <span className="font-sans text-base font-medium text-moss">of {stats.allocated || participantCount}</span>
          </>
        }
        detail={
          stats.failed > 0 ? (
            <span className="font-semibold text-holly-700">{stats.failed} failed</span>
          ) : stats.allocated === 0 ? (
            'Sent after the draw is made'
          ) : stats.sent === stats.allocated ? (
            'Everyone has their recipient'
          ) : (
            `${stats.notSent} still to send`
          )
        }
      >
        <div className="h-1.5 overflow-hidden rounded-full bg-spruce-50" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Emails sent">
          <div className="h-full rounded-full bg-[#2f8a50] transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
      </Tile>
    </div>
  );
}

export function DrawPanel({
  participantCount,
  settings,
  stats,
  revealed,
  busy,
  sendProgress,
  onGenerate,
  onSend,
  onToggleReveal,
}: {
  participantCount: number;
  settings: EventSettings;
  stats: DrawStats;
  revealed: boolean;
  busy: string | null;
  sendProgress: { done: number; total: number } | null;
  onGenerate: () => void;
  onSend: (mode: Exclude<SendMode, 'one'>) => void;
  onToggleReveal: () => void;
}) {
  const tooFew = participantCount < 2;
  const sending = busy === 'send';

  let heading: string;
  let body: ReactNode;
  if (stats.locked) {
    heading = 'Allocations are locked';
    body =
      stats.notSent + stats.failed === 0
        ? 'Every participant has been sent their recipient. Resend or copy an individual email from the list below if someone can’t find theirs.'
        : 'Emails have started going out, so the draw can no longer change. Finish sending to the remaining people below.';
  } else if (stats.drawExists) {
    heading = `Draw ready for ${stats.allocated} people`;
    body = `Generated ${formatTimestamp(settings.draw_generated_at, settings.timezone)}. You can regenerate it as often as you like until the emails go out. Allocations are hidden unless you choose to reveal them.`;
  } else if (tooFew) {
    heading = 'Make the draw';
    body = 'Add at least two participants to make the draw. Odd and even numbers both work.';
  } else {
    heading = 'Make the draw';
    body = `Each of the ${participantCount} participants is given one secret recipient, chosen at random. Nobody can draw themselves, and everyone receives exactly one gift. Making the draw closes registrations.`;
  }

  return (
    <section className="relative overflow-hidden rounded-2xl bg-spruce-800 text-parchment shadow-lift">
      <Sparkles className="pointer-events-none absolute -top-3 right-6 size-28 text-gilt-300 opacity-[0.07]" aria-hidden />
      <div className="relative flex flex-col gap-6 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-[60ch]">
          <h2 className="flex items-center gap-2.5 font-display text-[1.6rem] leading-tight">
            {stats.locked && <Lock className="size-5 text-gilt-300" aria-hidden />}
            {heading}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-parchment/80">{body}</p>
        </div>

        <div className="flex flex-wrap gap-2.5 lg:justify-end">
          {!stats.locked && (
            <Button
              variant={stats.drawExists ? 'onDark' : 'red'}
              size="lg"
              icon={stats.drawExists ? <RefreshCw className="size-4" /> : <Shuffle className="size-[18px]" />}
              disabled={tooFew || sending}
              loading={busy === 'draw'}
              onClick={onGenerate}
            >
              {stats.drawExists ? 'Regenerate draw' : 'Generate Kris Kringle Draw'}
            </Button>
          )}
          {stats.drawExists && stats.notSent > 0 && (
            <Button
              variant="red"
              size="lg"
              icon={<Send className="size-4" />}
              loading={sending}
              disabled={busy !== null && !sending}
              onClick={() => onSend('pending')}
            >
              {stats.locked ? `Send remaining emails (${stats.notSent})` : 'Send Kris Kringle Emails'}
            </Button>
          )}
          {stats.failed > 0 && (
            <Button
              variant={stats.notSent > 0 ? 'onDark' : 'red'}
              size="lg"
              icon={<RefreshCw className="size-4" />}
              disabled={busy !== null}
              onClick={() => onSend('failed')}
            >
              Retry failed emails ({stats.failed})
            </Button>
          )}
          {stats.drawExists && (
            <Button
              variant="onDark"
              size="lg"
              icon={revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              loading={busy === 'reveal'}
              onClick={onToggleReveal}
            >
              {revealed ? 'Hide allocations' : 'Reveal allocations'}
            </Button>
          )}
        </div>
      </div>

      {sendProgress && (
        <div className="relative border-t border-white/10 px-6 py-4 sm:px-8" aria-live="polite">
          <div className="flex items-center justify-between text-sm">
            <span>Sending emails…</span>
            <span className="tabular-nums text-gilt-300">
              {sendProgress.done} of {sendProgress.total}
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gilt-500 transition-[width] duration-300"
              style={{ width: `${sendProgress.total ? (sendProgress.done / sendProgress.total) * 100 : 0}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
