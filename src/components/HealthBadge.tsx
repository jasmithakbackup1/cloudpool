import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { AccountHealth } from '@/storage/accountHealth';

const TONE_STYLES = {
  ok: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
  warn: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200',
  error: 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300',
} as const;

export function HealthBadge({ health }: { health: AccountHealth }) {
  const Icon = health.tone === 'ok' ? CheckCircle2 : health.tone === 'warn' ? AlertTriangle : XCircle;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${TONE_STYLES[health.tone]}`}
    >
      <Icon className="h-3 w-3" /> {health.label}
    </span>
  );
}
