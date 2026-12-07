import type { ReactNode } from 'react';
import { CalendarCheck2, CalendarClock, Gift } from 'lucide-react';
import { formatBudget, formatEventDate } from '@/lib/format';
import type { PublicEvent } from '@/lib/types';
import { cx } from './ui';

/** Small holly sprig used as the brand mark. */
export function HollyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 32" className={className} aria-hidden>
      <path
        d="M20 19C16.5 11.5 9 8.2 2.5 10.2c2.4 1 3.4 2.7 3.2 4.6 2-.6 3.6-.1 4.7 1.4 1.2-1.5 3-1.8 4.9-1 .1 1.8 1.4 3.1 4.7 3.8Z"
        fill="#2b634a"
      />
      <path
        d="M20 19c3.5-7.5 11-10.8 17.5-8.8-2.4 1-3.4 2.7-3.2 4.6-2-.6-3.6-.1-4.7 1.4-1.2-1.5-3-1.8-4.9-1-.1 1.8-1.4 3.1-4.7 3.8Z"
        fill="#3d7a5c"
      />
      <circle cx="16.6" cy="21.6" r="3.6" fill="#b4232c" />
      <circle cx="23.4" cy="21.6" r="3.6" fill="#c42a33" />
      <circle cx="20" cy="26.4" r="3.6" fill="#9e1f27" />
      <circle cx="15.6" cy="20.5" r="1" fill="#fff" opacity=".45" />
    </svg>
  );
}

const TAG_CLIP =
  'polygon(64px 0, calc(100% - 64px) 0, 100% 64px, 100% 100%, 0 100%, 0 64px)';

/** The signature element: event details written on a hanging gift tag. */
export function GiftTag({ event, swing = false }: { event: PublicEvent; swing?: boolean }) {
  const closes = formatEventDate(event.registration_close_date);
  const exchange = formatEventDate(event.exchange_date);

  return (
    <div
      className={cx(
        'relative pt-14 lg:origin-[50%_94px] lg:-rotate-2',
        swing && 'lg:animate-tag-swing',
      )}
    >
      <div className="drop-shadow-[0_18px_28px_rgb(23_59_44/0.28)]">
      <div
        className="relative overflow-hidden rounded-b-[26px] bg-spruce-800 px-7 pt-20 pb-9 text-parchment sm:px-11 sm:pb-11"
        style={{ clipPath: TAG_CLIP }}
      >
        {/* Eyelet */}
        <span className="absolute top-7 left-1/2 size-7 -translate-x-1/2 rounded-full bg-parchment ring-[5px] ring-gilt-500" aria-hidden />
        {/* Faint scattered stars */}
        <svg className="absolute -top-2 right-0 h-44 w-56 text-gilt-300 opacity-[0.16]" viewBox="0 0 220 170" aria-hidden>
          {[
            [180, 40, 9],
            [140, 90, 5],
            [200, 120, 6],
            [96, 34, 4],
            [160, 150, 3.5],
          ].map(([x, y, r]) => (
            <path
              key={`${x}-${y}`}
              d={`M${x} ${y - r * 2}L${x + r * 0.5} ${y - r * 0.5}L${x + r * 2} ${y}L${x + r * 0.5} ${y + r * 0.5}L${x} ${y + r * 2}L${x - r * 0.5} ${y + r * 0.5}L${x - r * 2} ${y}L${x - r * 0.5} ${y - r * 0.5}Z`}
              fill="currentColor"
            />
          ))}
        </svg>

        <h1 className="relative font-display text-[clamp(2.1rem,4.6vw,3.35rem)] leading-[1.06] tracking-[-0.01em] text-balance">
          {event.event_name}
        </h1>
        <div className="relative my-7 h-px bg-linear-to-r from-gilt-500/80 via-gilt-500/40 to-transparent" />

        <dl className="relative grid gap-5">
          <TagFact icon={<Gift className="size-[18px]" />} label="Spend up to" value={formatBudget(event.budget_amount)} />
          <TagFact icon={<CalendarClock className="size-[18px]" />} label="Sign up by" value={closes ?? 'Open until the organiser closes it'} />
          <TagFact icon={<CalendarCheck2 className="size-[18px]" />} label="Gift exchange" value={exchange ?? 'Date to be announced'} />
        </dl>
      </div>
      </div>

      {/* Ribbon threaded through the eyelet, drawn over the tag */}
      <svg
        viewBox="0 0 300 100"
        className="pointer-events-none absolute top-0 left-[calc(50%-60px)] h-[100px] w-[300px] overflow-visible text-gilt-500"
        fill="none"
        aria-hidden
      >
        <path d="M60 97C57 62 86 38 136 38s96 12 162-30" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M60 97C51 66 30 50 6 44" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity=".75" />
      </svg>

    </div>
  );
}

function TagFact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3.5">
      <span className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-white/6 text-gilt-300 ring-1 ring-gilt-300/25">
        {icon}
      </span>
      <div>
        <dt className="text-[13px] text-gilt-300/90">{label}</dt>
        <dd className="font-display text-[1.35rem] leading-snug">{value}</dd>
      </div>
    </div>
  );
}

export function OrganiserNote({ message }: { message: string }) {
  return (
    <figure className="rounded-2xl border-l-[3px] border-gilt-500 bg-parchment-deep/80 px-6 py-5">
      <blockquote className="text-[15px] leading-relaxed whitespace-pre-line text-ink">{message}</blockquote>
      <figcaption className="mt-3 text-[13px] text-moss">Message from the organiser</figcaption>
    </figure>
  );
}
