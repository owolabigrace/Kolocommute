import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { color } from '@/theme/tokens';

const W = 360;
const H = 240;
const rnd = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};
// x, y, w, h of the skyline blocks
const BUILDINGS: [number, number, number, number][] = [
  [0, 96, 34, 100], [30, 62, 30, 134], [58, 108, 38, 88], [94, 74, 28, 122], [120, 112, 34, 84], [150, 56, 30, 140],
  [296, 100, 36, 96], [326, 70, 34, 126],
];

function Skyline() {
  return (
    <G>
      {/* cable-stayed bridge (the Lekki-Ikoyi pylon) behind the blocks */}
      <Rect x={186} y={160} width={140} height={4} fill={color.danfo} opacity={0.55} />
      <Path d="M246 164 Q249 96 251 22 Q253 96 256 164 Z" fill="#2B2410" />
      {Array.from({ length: 9 }, (_, i) => {
        const x = 196 + i * 15;
        return <Line key={i} x1={251} y1={30} x2={x} y2={160} stroke={color.danfo} strokeWidth={1} opacity={0.4} />;
      })}
      {BUILDINGS.map(([x, y, w, h], b) => (
        <G key={b}>
          <Rect x={x} y={y} width={w} height={h} fill="#17140C" />
          {Array.from({ length: Math.floor((h - 10) / 12) }, (_, r) =>
            Array.from({ length: Math.floor((w - 6) / 8) }, (_, c) => (
              <Rect
                key={`${r}-${c}`}
                x={x + 5 + c * 8}
                y={y + 7 + r * 12}
                width={4}
                height={6}
                fill={rnd(b * 97 + r * 13 + c * 7) > 0.6 ? color.danfo : '#2A2412'}
                opacity={0.95}
              />
            )),
          )}
        </G>
      ))}
      {/* road */}
      <Rect x={0} y={192} width={W} height={H - 192} fill="#141414" />
      <Line x1={0} y1={193} x2={W} y2={193} stroke={color.danfo} strokeWidth={1.5} opacity={0.5} />
      {Array.from({ length: 10 }, (_, i) => (
        <Rect key={i} x={6 + i * 38} y={218} width={22} height={3.5} rx={1.7} fill={color.danfo} opacity={0.85} />
      ))}
    </G>
  );
}

function Bus() {
  return (
    <G transform="translate(66 108)">
      {/* headlight beam */}
      <Path d="M218 58 L300 36 L300 90 L218 66 Z" fill={color.danfo} opacity={0.12} />
      {/* wheel arches + wheels */}
      <Circle cx={50} cy={76} r={17} fill="#000" />
      <Circle cx={174} cy={76} r={17} fill="#000" />
      {/* body */}
      <Path d="M8 22 Q8 8 24 8 L176 8 Q196 8 204 26 L214 52 Q220 58 220 68 L220 76 L4 76 L4 30 Z" fill={color.danfo} />
      <Path d="M4 66 L220 66 L220 76 L4 76 Z" fill={color.danfoDeep} opacity={0.55} />
      {/* windows */}
      {[16, 50, 84, 118, 152].map((x) => (
        <Rect key={x} x={x} y={16} width={28} height={22} rx={3} fill="#14110A" />
      ))}
      <Path d="M184 16 L197 16 Q203 27 208 38 L184 38 Z" fill="#14110A" />
      {/* the stripe, with the slogan */}
      <Rect x={4} y={44} width={216} height={14} fill="#000" />
      <SvgText x={12} y={55} fontFamily="Danfo" fontSize={8.5} fill={color.danfo} letterSpacing={0.8}>
        GOD&apos;S TIME IS THE BEST
      </SvgText>
      <Line x1={118} y1={38} x2={118} y2={76} stroke={color.danfoDeep} strokeWidth={1.6} />
      <Rect x={110} y={62} width={6} height={2.4} rx={1} fill="#000" opacity={0.6} />
      {/* front */}
      <Circle cx={213} cy={62} r={4.2} fill="#FFF3C0" />
      <Rect x={207} y={70} width={14} height={5} rx={2} fill="#9C998F" />
      {/* wheels */}
      <Circle cx={50} cy={78} r={14} fill="#0A0A0A" />
      <Circle cx={50} cy={78} r={6} fill="#9C998F" />
      <Circle cx={174} cy={78} r={14} fill="#0A0A0A" />
      <Circle cx={174} cy={78} r={6} fill="#9C998F" />
    </G>
  );
}

/** Night-time Lagos: skyline, bridge pylon, and a danfo rolling in. The bus entrance is the screen's one orchestrated motion. */
export function DanfoScene() {
  const { width } = useWindowDimensions();
  const slide = useRef(new Animated.Value(width * 0.7)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: 0, duration: 1100, delay: 250, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [slide]);
  return (
    <View style={styles.fill} accessibilityElementsHidden importantForAccessibility="no">
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice">
        <Skyline />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: slide }] }]}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice">
          <Bus />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, overflow: 'hidden' } });
