import { Text, type TextProps, type TextStyle } from 'react-native';
import { color as palette, type TypeVariant, type } from '@/theme/tokens';

export interface AppTextProps extends TextProps {
  variant?: TypeVariant;
  color?: string;
  align?: TextStyle['textAlign'];
}

export function AppText({ variant = 'body', color = palette.ink, align, style, ...rest }: AppTextProps) {
  return <Text {...rest} style={[type[variant], { color, textAlign: align }, style]} />;
}
