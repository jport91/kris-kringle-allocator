import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { CheckCircle2, Loader2, TriangleAlert, X } from 'lucide-react';
import type { NotificationStatus } from '@/lib/types';

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* ---------- Button ---------- */

type Variant = 'red' | 'green' | 'secondary' | 'ghost' | 'danger' | 'onDark';
type Size = 'sm' | 'md' | 'lg';

const VARIANTS: Record<Variant, string> = {
  red: 'bg-holly-600 text-white hover:bg-holly-700 active:bg-holly-800 shadow-[0_1px_0_rgb(0_0_0/0.12),inset_0_1px_0_rgb(255_255_255/0.12)]',
  green: 'bg-spruce-800 text-white hover:bg-spruce-700 active:bg-spruce-900 shadow-[0_1px_0_rgb(0_0_0/0.12),inset_0_1px_0_rgb(255_255_255/0.08)]',
  secondary: 'bg-white text-spruce-900 ring-1 ring-inset ring-spruce-800/15 hover:bg-spruce-50 hover:ring-spruce-800/25',
  ghost: 'text-spruce-800 hover:bg-spruce-800/6',
  danger: 'bg-white text-holly-700 ring-1 ring-inset ring-holly-600/30 hover:bg-holly-50',
  onDark: 'text-parchment/90 ring-1 ring-inset ring-parchment/20 hover:bg-white/8 hover:text-white',
};

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-[10px]',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-xl',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  className,
  tone = 'default',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: 'default' | 'danger' }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-35',
        tone === 'danger' ? 'text-holly-700 hover:bg-holly-50' : 'text-moss hover:bg-spruce-800/6 hover:text-spruce-900',
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ---------- Form fields ---------- */

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}

export function Field({ label, hint, error, optional, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="flex items-baseline justify-between gap-3 text-sm font-semibold text-spruce-900">
        <span>{label}</span>
        {optional && <span className="text-xs font-normal text-fog">Optional</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && !error && (
        <p id={hintId} className="text-[13px] leading-snug text-moss">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-[13px] font-medium leading-snug text-holly-700">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx('input', props.className)} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx('input resize-y leading-relaxed', props.className)} />;
}

/* ---------- Status badge ---------- */

const STATUS: Record<NotificationStatus, { label: string; className: string; dot: string }> = {
  not_sent: { label: 'Not sent', className: 'bg-[#eef0ee] text-[#59625c]', dot: 'bg-[#9aa29d]' },
  sending: { label: 'Sending', className: 'bg-[#eef0ee] text-[#59625c]', dot: 'bg-gilt-500 animate-pulse' },
  sent: { label: 'Sent', className: 'bg-[#e3f1e7] text-[#1f6b3d]', dot: 'bg-[#2f8a50]' },
  failed: { label: 'Failed', className: 'bg-holly-50 text-holly-700', dot: 'bg-holly-600' },
};

export function StatusBadge({ status, title }: { status: NotificationStatus; title?: string }) {
  const s = STATUS[status];
  return (
    <span
      title={title}
      className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap', s.className)}
    >
      <span className={cx('size-1.5 rounded-full', s.dot)} aria-hidden />
      {s.label}
    </span>
  );
}

/* ---------- Modal (native <dialog>: focus trap + Escape for free) ---------- */

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  dismissible?: boolean;
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md', dismissible = true }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(e) => {
        if (dismissible && e.target === ref.current) onClose();
      }}
      className={cx(
        'm-auto w-[calc(100%-2rem)] rounded-2xl bg-white p-0 text-ink shadow-lift backdrop:bg-transparent open:animate-rise',
        size === 'sm' && 'max-w-md',
        size === 'md' && 'max-w-lg',
        size === 'lg' && 'max-w-2xl',
      )}
    >
      {open && (
        <div className="flex max-h-[min(88dvh,760px)] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-spruce-800/8 px-6 pt-5 pb-4">
            <div>
              <h2 id={titleId} className="font-display text-xl text-spruce-900">
                {title}
              </h2>
              {description && <div className="mt-1 text-sm leading-relaxed text-moss">{description}</div>}
            </div>
            {dismissible && (
              <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2">
                <X className="size-4" />
              </IconButton>
            )}
          </div>
          {children && <div className="overflow-y-auto px-6 py-5">{children}</div>}
          {footer && (
            <div className="flex flex-col-reverse gap-2 border-t border-spruce-800/8 bg-parchment/60 px-6 py-4 sm:flex-row sm:justify-end">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}

/* ---------- Toasts ---------- */

interface Toast {
  id: number;
  tone: 'success' | 'error';
  message: string;
}

const ToastContext = createContext<(tone: Toast['tone'], message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((tone: Toast['tone'], message: string) => {
    const id = nextId.current++;
    setToasts((list) => [...list.slice(-3), { id, tone, message }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), tone === 'error' ? 7000 : 4000);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={cx(
              'pointer-events-auto flex max-w-sm animate-rise items-start gap-2.5 rounded-xl px-4 py-3 text-sm font-medium shadow-lift',
              t.tone === 'success' ? 'bg-spruce-900 text-parchment' : 'bg-holly-700 text-white',
            )}
          >
            {t.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-gilt-300" aria-hidden />
            ) : (
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  return useMemo(
    () => ({ success: (m: string) => push('success', m), error: (m: string) => push('error', m) }),
    [push],
  );
}

/* ---------- Misc ---------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-5 animate-spin text-gilt-600', className)} aria-label="Loading" />;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-2xl bg-white shadow-card ring-1 ring-spruce-800/8', className)}>{children}</section>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'error'; children: ReactNode }) {
  return (
    <div
      className={cx(
        'flex gap-2.5 rounded-xl px-3.5 py-3 text-[13px] leading-relaxed',
        tone === 'info' && 'bg-spruce-50 text-spruce-900',
        tone === 'warning' && 'bg-gilt-100 text-[#5b4413]',
        tone === 'error' && 'bg-holly-50 text-holly-800',
      )}
    >
      <TriangleAlert className={cx('mt-0.5 size-4 shrink-0', tone === 'info' && 'hidden')} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
