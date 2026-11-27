import { Redirect, Tabs } from 'expo-router';
import { useSession } from '@/state/session';
import { tabIcon, tabScreenOptions } from '@/theme/navigation';

export const unstable_settings = { initialRouteName: 'pay' };

export default function PassengerLayout() {
  const wallet = useSession((s) => s.wallet);
  const role = useSession((s) => s.role);
  if (!wallet || role !== 'passenger') return <Redirect href="/" />;
  return (
    <Tabs screenOptions={tabScreenOptions}>
      <Tabs.Screen name="pass" options={{ title: 'Pass', tabBarIcon: tabIcon('pass') }} />
      <Tabs.Screen name="pay" options={{ title: 'Pay', tabBarIcon: tabIcon('qr') }} />
      <Tabs.Screen name="rides" options={{ title: 'Rides', tabBarIcon: tabIcon('list') }} />
    </Tabs>
  );
}
