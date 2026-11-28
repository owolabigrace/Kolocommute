import { Image, StyleSheet } from 'react-native';

/** Paint-and-dust texture over yellow surfaces. Purely decorative and ignores touches. */
export function Grain({ opacity = 0.7 }: { opacity?: number }) {
  return (
    <Image
      source={require('../../assets/grain.png')}
      resizeMode="repeat"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[StyleSheet.absoluteFill, { opacity }]}
    />
  );
}
