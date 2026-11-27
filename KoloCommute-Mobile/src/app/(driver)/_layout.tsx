import { Redirect, Tabs } from 'expo-router';
import { useSession } from '@/state/session';
import { tabIcon, tabScreenOptions } from '@/theme/navigation';

export const unstable_settings = { initialRouteName: 'collect' };

export default function DriverLayout() {
  const wallet = useSession((s) => s.wallet);
  const role = useSession((s) => s.role);
  if (!wallet || role !== 'driver') return <Redirect href="/" />;
  return (
    <Tabs screenOptions={tabScreenOptions}>
      <Tabs.Screen name="collect" options={{ title: 'Collect', tabBarIcon: tabIcon('scan') }} />
      <Tabs.Screen name="today" options={{ title: 'Today', tabBarIcon: tabIcon('coins') }} />
    </Tabs>
  );
}
