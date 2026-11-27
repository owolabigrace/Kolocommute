import { Redirect } from 'expo-router';
import { useSession } from '@/state/session';

/** Entry gate: wallet -> role -> the right home. */
export default function Index() {
  const wallet = useSession((s) => s.wallet);
  const role = useSession((s) => s.role);
  if (!wallet) return <Redirect href="/connect" />;
  if (!role) return <Redirect href="/role" />;
  return <Redirect href={role === 'driver' ? '/(driver)/collect' : '/(passenger)/pay'} />;
}
