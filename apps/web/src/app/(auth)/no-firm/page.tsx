import Link from 'next/link';
import { AuthCard } from '@/components/auth/auth-card';
import { Button } from '@/components/ui/button';

export default function NoFirmPage() {
  return (
    <AuthCard
      title="You're not in a firm yet"
      subtitle="Your account isn't part of any active firm. Ask your firm's admin to invite you, or start your own."
    >
      <Button asChild className="w-full">
        <Link href="/signup">Start a firm</Link>
      </Button>
    </AuthCard>
  );
}
