import { StyleSheet, View, type ColorValue } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { color, font, radius } from './tokens';

/** Shared bottom-tab styling: a danfo-yellow pill sits behind the active icon. */
export const tabScreenOptions = {
  headerShown: false,
  tabBarActiveTintColor: color.ink,
  tabBarInactiveTintColor: color.inkSoft,
  tabBarLabelStyle: { fontFamily: font.bold, fontSize: 12, marginTop: 2 },
  tabBarStyle: { backgroundColor: color.paper, borderTopColor: color.line, borderTopWidth: StyleSheet.hairlineWidth, height: 68, paddingTop: 6, paddingBottom: 8 },
} as const;

export function tabIcon(name: IconName) {
  // eslint-disable-next-line react/display-name
  return ({ focused, color: tint }: { focused: boolean; color: ColorValue }) => (
    <View style={[styles.pill, focused && { backgroundColor: color.danfo }]}>
      <Icon name={name} size={22} color={String(tint)} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { width: 54, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
