import { ArrowRight, Copy, Download, Link2, Mail, Pencil, Search, Send, Trash2, UserPlus } from 'lucide-react';
import { formatShortDate } from '@/lib/format';
import type { NotificationInfo, Participant } from '@/lib/types';
import { Button, Card, IconButton, StatusBadge } from '@/components/ui';
import type { DrawStats } from './Dashboard';

interface Props {
  participants: Participant[];
  notifications: Record<string, NotificationInfo>;
  revealed: Record<string, string> | null;
  nameById: Record<string, string>;
  stats: DrawStats;
  timeZone: string;
  search: string;
  onSearch: (value: string) => void;
  busy: string | null;
  signupUrl: string;
  onCopyLink: () => void;
  onAdd: () => void;
  onEdit: (p: Participant) => void;
  onDelete: (p: Participant) => void;
  onSendOne: (p: Participant) => void;
  onCopyEmail: (p: Participant) => void;
  onExport: () => void;
}

export function ParticipantsCard(props: Props) {
  const { participants, notifications, revealed, search, onSearch, stats } = props;
  const query = search.trim().toLowerCase();
  const filtered = query
    ? participants.filter((p) =>
        [p.full_name, p.email, p.preferences, p.avoid ?? ''].some((field) => field.toLowerCase().includes(query)),
      )
    : participants;

  return (
    <Card>
      <div className="flex flex-col gap-4 border-b border-spruce-800/8 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="font-display text-xl text-spruce-900">Participants</h2>
          <p className="mt-0.5 text-[13px] text-moss">
            {query ? `${filtered.length} of ${participants.length} shown` : `${participants.length} registered`}
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <label className="relative block">
            <span className="sr-only">Search participants</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fog" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Search name, email or gift idea"
              className="input h-10 py-0 pl-9 sm:w-64"
            />
          </label>
          <div className="flex gap-2.5">
            <Button
              variant="green"
              icon={<UserPlus className="size-4" />}
              onClick={props.onAdd}
              disabled={stats.locked}
              title={stats.locked ? 'The participant list is locked once emails go out' : undefined}
              className="flex-1 sm:flex-none"
            >
              Add participant
            </Button>
            <Button icon={<Download className="size-4" />} onClick={props.onExport} disabled={participants.length === 0} className="flex-1 sm:flex-none">
              Export CSV
            </Button>
          </div>
        </div>
      </div>

      {participants.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <Mail className="mx-auto size-8 text-gilt-500" aria-hidden />
          <h3 className="mt-3 font-display text-lg text-spruce-900">No one has signed up yet</h3>
          <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-moss">
            Share the sign-up link with staff, or add people yourself.
          </p>
          <p className="mt-3 text-sm font-semibold break-all text-spruce-800">{props.signupUrl}</p>
          <Button className="mt-4" icon={<Link2 className="size-4" />} onClick={props.onCopyLink}>
            Copy sign-up link
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-moss">No participants match "{search}".</p>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-spruce-800/8 text-[13px] text-moss">
                  <th scope="col" className="py-3 pr-3 pl-6 font-medium">Name</th>
                  <th scope="col" className="px-3 py-3 font-medium">Email</th>
                  <th scope="col" className="px-3 py-3 font-medium">Gift preferences</th>
                  <th scope="col" className="px-3 py-3 font-medium whitespace-nowrap">Registered</th>
                  <th scope="col" className="px-3 py-3 font-medium">Notification</th>
                  {revealed && <th scope="col" className="px-3 py-3 font-medium whitespace-nowrap">Buying for</th>}
                  <th scope="col" className="py-3 pr-5 pl-3 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-spruce-800/6">
                {filtered.map((p) => (
                  <Row key={p.id} p={p} {...props} />
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-spruce-800/8 md:hidden">
            {filtered.map((p) => {
              const note = notifications[p.id];
              return (
                <li key={p.id} className="space-y-2.5 px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{p.full_name}</p>
                      <p className="truncate text-[13px] text-moss">{p.email}</p>
                    </div>
                    <StatusBadge status={note?.notification_status ?? 'not_sent'} title={note?.notification_error ?? undefined} />
                  </div>
                  <p className="line-clamp-3 text-[13px] leading-relaxed text-ink/85">{p.preferences}</p>
                  {p.avoid && <p className="text-[13px] text-holly-700">Avoid: {p.avoid}</p>}
                  {note?.notification_status === 'failed' && note.notification_error && (
                    <p className="text-[12px] text-holly-700">{note.notification_error}</p>
                  )}
                  {revealed?.[p.id] && (
                    <p className="flex items-center gap-1.5 text-[13px] font-semibold text-spruce-800">
                      <ArrowRight className="size-3.5" aria-hidden /> {props.nameById[revealed[p.id]]}
                    </p>
                  )}
                  <div className="flex items-center justify-between">
                    <p className="text-[12px] text-fog">Registered {formatShortDate(p.created_at, props.timeZone)}</p>
                    <Actions p={p} {...props} />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

function Row({ p, ...props }: Props & { p: Participant }) {
  const note = props.notifications[p.id];
  return (
    <tr className="align-top hover:bg-parchment/60">
      <td className="min-w-[150px] py-3.5 pr-3 pl-6">
        <p className="font-semibold text-ink">{p.full_name}</p>
        {p.source === 'admin' && <p className="mt-0.5 text-[12px] text-fog">Added by organiser</p>}
      </td>
      <td className="max-w-[240px] truncate px-3 py-3.5 text-moss" title={p.email}>{p.email}</td>
      <td className="max-w-[280px] px-3 py-3.5">
        <p className="line-clamp-2 leading-relaxed text-ink/85" title={p.preferences}>
          {p.preferences}
        </p>
        {p.avoid && (
          <p className="mt-1 line-clamp-1 text-[12px] text-holly-700" title={p.avoid}>
            Avoid: {p.avoid}
          </p>
        )}
      </td>
      <td className="px-3 py-3.5 whitespace-nowrap text-moss">{formatShortDate(p.created_at, props.timeZone)}</td>
      <td className="px-3 py-3.5">
        <StatusBadge status={note?.notification_status ?? 'not_sent'} title={note?.notification_error ?? undefined} />
        {note?.notification_status === 'failed' && note.notification_error && (
          <p className="mt-1 max-w-[180px] text-[12px] leading-snug text-holly-700">{note.notification_error}</p>
        )}
        {note?.notification_status === 'sent' && note.notification_method === 'manual' && (
          <p className="mt-1 text-[12px] text-fog">Sent manually</p>
        )}
      </td>
      {props.revealed && (
        <td className="px-3 py-3.5 font-semibold whitespace-nowrap text-spruce-800">
          {props.revealed[p.id] ? props.nameById[props.revealed[p.id]] : '—'}
        </td>
      )}
      <td className="py-2.5 pr-4 pl-3">
        <Actions p={p} {...props} />
      </td>
    </tr>
  );
}

function Actions({ p, notifications, stats, busy, onEdit, onDelete, onSendOne, onCopyEmail }: Props & { p: Participant }) {
  const status = notifications[p.id]?.notification_status;
  const hasAllocation = stats.drawExists && Boolean(status);
  return (
    <div className="flex justify-end gap-0.5">
      <IconButton label={`Edit ${p.full_name}`} onClick={() => onEdit(p)}>
        <Pencil className="size-4" />
      </IconButton>
      {hasAllocation && (
        <>
          <IconButton label={`Copy email for ${p.full_name}`} onClick={() => onCopyEmail(p)}>
            <Copy className="size-4" />
          </IconButton>
          <IconButton
            label={status === 'not_sent' ? `Send email to ${p.full_name}` : `Resend email to ${p.full_name}`}
            disabled={status === 'sending' || busy !== null}
            onClick={() => onSendOne(p)}
          >
            <Send className="size-4" />
          </IconButton>
        </>
      )}
      <IconButton
        label={stats.locked ? 'Participants can’t be removed after emails go out' : `Remove ${p.full_name}`}
        tone="danger"
        disabled={stats.locked}
        onClick={() => onDelete(p)}
      >
        <Trash2 className="size-4" />
      </IconButton>
    </div>
  );
}
