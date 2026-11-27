import { useQuery } from '@tanstack/react-query';
import { api } from '@/api';

export const qk = {
  pass: (w: string) => ['pass', w] as const,
  txs: (w: string) => ['txs', w] as const,
  tx: (id: string, w: string) => ['tx', id, w] as const,
  routes: ['routes'] as const,
  today: (w: string) => ['today', w] as const,
};

export function usePass(wallet: string | undefined, pollMs = 15_000) {
  return useQuery({
    queryKey: qk.pass(wallet ?? ''),
    queryFn: () => api.getPass(wallet!),
    enabled: !!wallet,
    refetchInterval: pollMs,
  });
}

export function useTransactions(wallet: string | undefined, pollMs: number | false = 15_000) {
  return useQuery({
    queryKey: qk.txs(wallet ?? ''),
    queryFn: () => api.listTransactions(wallet!),
    enabled: !!wallet,
    refetchInterval: pollMs,
  });
}

export function useTransaction(id: string | undefined, wallet: string | undefined) {
  return useQuery({
    queryKey: qk.tx(id ?? '', wallet ?? ''),
    queryFn: () => api.getTransaction(id!, wallet!),
    enabled: !!id && !!wallet,
    // keep checking while the settlement is still pending
    refetchInterval: (q) => (q.state.data?.status === 'pending' ? 2_000 : false),
  });
}

export function useRoutes() {
  return useQuery({ queryKey: qk.routes, queryFn: () => api.listRoutes(), staleTime: 5 * 60_000 });
}

export function useDriverToday(wallet: string | undefined) {
  return useQuery({
    queryKey: qk.today(wallet ?? ''),
    queryFn: () => api.getDriverToday(wallet!),
    enabled: !!wallet,
    refetchInterval: 10_000,
  });
}
