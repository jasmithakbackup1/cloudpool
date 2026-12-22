export function StorageBar({
  percent,
  size = 'md',
}: {
  percent: number;
  size?: 'sm' | 'md' | 'lg';
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const color =
    clamped >= 95
      ? 'bg-red-500'
      : clamped >= 80
      ? 'bg-amber-500'
      : 'bg-blue-600 dark:bg-blue-500';
  const height = size === 'sm' ? 'h-1.5' : size === 'lg' ? 'h-3' : 'h-2';

  return (
    <div className={`w-full ${height} rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden`}>
      <div
        className={`${height} ${color} rounded-full transition-all duration-300`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
