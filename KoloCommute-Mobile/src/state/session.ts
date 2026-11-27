import { create } from 'zustand';
import { getItem, setItem, deleteItem } from '@/lib/storage';
import { isMock } from '@/lib/config';
import { disconnectWallet, restoreWallet, type WalletSession } from '@/wallet';

export type Role = 'passenger' | 'driver';
const KEY = 'kolo.session';

interface Persisted {
  wallet: WalletSession | null;
  role: Role | null;
  /** `${wallet}:${deviceKey}` that has completed device registration */
  registeredFor: string | null;
}

interface SessionState extends Persisted {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setWallet: (wallet: WalletSession) => void;
  setRole: (role: Role) => void;
  markRegistered: (marker: string) => void;
  signOut: () => Promise<void>;
}

function persist(s: Persisted) {
  void setItem(KEY, JSON.stringify({ wallet: s.wallet, role: s.role, registeredFor: s.registeredFor }));
}

export const useSession = create<SessionState>((set, get) => ({
  hydrated: false,
  wallet: null,
  role: null,
  registeredFor: null,

  hydrate: async () => {
    let saved: Persisted = { wallet: null, role: null, registeredFor: null };
    try {
      const raw = await getItem(KEY);
      if (raw) saved = { ...saved, ...(JSON.parse(raw) as Partial<Persisted>) };
    } catch {
      /* corrupted session: start fresh */
    }
    const wallet = saved.wallet ? await restoreWallet(saved.wallet) : null;
    set({
      hydrated: true,
      wallet,
      role: wallet ? saved.role : null,
      // The mock backend forgets devices when the app restarts, so demo builds always re-register.
      registeredFor: wallet && !isMock ? saved.registeredFor : null,
    });
  },

  setWallet: (wallet) => {
    // A different wallet means a different pass: registration must be redone.
    const prev = get().wallet;
    const registeredFor = prev?.address === wallet.address ? get().registeredFor : null;
    set({ wallet, registeredFor });
    persist(get());
  },

  setRole: (role) => {
    set({ role });
    persist(get());
  },

  markRegistered: (marker) => {
    set({ registeredFor: marker });
    persist(get());
  },

  signOut: async () => {
    const { wallet } = get();
    if (wallet) await disconnectWallet(wallet);
    set({ wallet: null, role: null, registeredFor: null });
    await deleteItem(KEY);
  },
}));
