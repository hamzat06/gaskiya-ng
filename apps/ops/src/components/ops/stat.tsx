import { Card } from '@/components/ui/card';

export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <Card className="px-4 py-4 sm:px-5">
      <p className="text-[0.8125rem] font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold text-evergreen sm:text-[1.75rem]">
        {value}
      </p>
      {hint ? <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}
