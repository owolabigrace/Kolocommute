/**
 * KoloCommute design tokens.
 *
 * Direction: Lagos danfo. A flat amber body, a hard black stripe, painted-lettering weight.
 * Light-only on purpose: the app is read in direct sun, at a bus door, one-handed.
 * One memorable element (the yellow Pay screen with its punch-ticket QR); everything else stays quiet.
 */
export const color = {
  pavement: '#E4E2DA', // screen ground: road dust
  paper: '#FFFFFF', // cards
  ink: '#1B1A17', // text
  inkSoft: '#5A5851', // secondary text (5.4:1 on pavement)
  line: '#D3D1CA', // hairlines
  danfo: '#FFB800', // the bus
  danfoPress: '#E0A000',
  danfoDeep: '#C98A00', // shading, wear, pinstripes
  stripe: '#000000', // the stripe
  go: '#0A7040', // confirmed
  goSoft: '#D7F0E2',
  stop: '#B52A14', // failed
  stopSoft: '#FBE1DB',
  wait: '#7A5C00', // pending text
  waitSoft: '#FFF0B8',
} as const;

export const font = {
  /** Danfo (Afrotype, Lagos): the hand-painted bus lettering. Caps only. Board moments, never body text. */
  board: 'Danfo',
  regular: 'Bricolage400',
  medium: 'Bricolage500',
  semibold: 'Bricolage600',
  bold: 'Bricolage700',
  black: 'Bricolage800',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, huge: 32, giant: 48 } as const;

export const radius = { sm: 10, md: 14, lg: 22, ticket: 26, pill: 999 } as const;

/** Type scale (roughly 1.25 ratio, tightened at display sizes). */
export const type = {
  display: { fontFamily: font.black, fontSize: 44, lineHeight: 46, letterSpacing: -1.2 },
  numeral: { fontFamily: font.black, fontSize: 56, lineHeight: 58, letterSpacing: -1.6 },
  board: { fontFamily: font.board, fontSize: 30, lineHeight: 34, letterSpacing: 0.5 },
  boardXL: { fontFamily: font.board, fontSize: 48, lineHeight: 50, letterSpacing: 0.5 },
  title: { fontFamily: font.bold, fontSize: 28, lineHeight: 32, letterSpacing: -0.6 },
  heading: { fontFamily: font.bold, fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
  body: { fontFamily: font.medium, fontSize: 16, lineHeight: 23, letterSpacing: 0 },
  bodyStrong: { fontFamily: font.bold, fontSize: 16, lineHeight: 23, letterSpacing: 0 },
  small: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, letterSpacing: 0.1 },
  smallStrong: { fontFamily: font.bold, fontSize: 14, lineHeight: 20, letterSpacing: 0.1 },
} as const;

export type TypeVariant = keyof typeof type;
