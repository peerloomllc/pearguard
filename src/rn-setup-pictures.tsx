// src/rn-setup-pictures.tsx
//
// Picture cards for first-run setup (mockup approved by Tim 2026-12-01:
// https://claude.ai/artifact/EfMVr2dbeWpZHejt2T5k88). Static drawing in
// react-native-svg, the moving parts in Animated views on top of it. With
// Reduce motion on, nothing moves and each picture shows its end state.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { View, Animated, Easing, AccessibilityInfo, StyleSheet, useWindowDimensions } from 'react-native'
import Svg, { Rect, Circle, Path, Line, Text as SvgText } from 'react-native-svg'
import { colors, radius } from './rn-theme'
import { t } from './rn-i18n'

const W = 342
const H_ROLE = 150
const H = 190

// Both setup screens pad 32 px a side. On a narrow phone the picture is scaled
// down to fit; it is never scaled up.
function Fit ({ h, label, children }: { h: number; label: string; children: ReactNode }) {
  const { width } = useWindowDimensions()
  const k = Math.min(1, (width - 64) / W)
  return (
    <View style={{ width: W * k, height: h * k, marginBottom: 20, alignSelf: 'center' }}
      accessible accessibilityRole="image" accessibilityLabel={label}>
      <View style={[styles.card, { height: h, position: 'absolute', left: (W * k - W) / 2, top: (h * k - h) / 2, transform: [{ scale: k }] }]}>
        {children}
      </View>
    </View>
  )
}

function useReduceMotion () {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    let live = true
    AccessibilityInfo.isReduceMotionEnabled().then((r) => { if (live) setReduce(r) }).catch(() => {})
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce)
    return () => { live = false; sub.remove() }
  }, [])
  return reduce
}

// A value that runs 0 -> 1 over `ms` and starts again, `delay` ms late. Held at
// `rest` when motion is reduced.
function useLoop (ms: number, reduce: boolean, rest = 1, delay = 0) {
  const v = useRef(new Animated.Value(rest)).current
  useEffect(() => {
    if (reduce) { v.setValue(rest); return }
    v.setValue(0)
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true }))
    const timer = setTimeout(() => loop.start(), delay)
    return () => { clearTimeout(timer); loop.stop() }
  }, [reduce, ms, delay])
  return v
}

// A dot that travels `dist` px along x, fading in and out at the ends.
function TravelDot ({ v, x, y, dist, hidden }: { v: Animated.Value; x: number; y: number; dist: number; hidden?: boolean }) {
  const translateX = v.interpolate({ inputRange: [0, 1], outputRange: [0, dist] })
  const opacity = hidden ? 0 : v.interpolate({ inputRange: [0, 0.15, 0.85, 1], outputRange: [0, 1, 1, 0] })
  return <Animated.View style={[styles.dot, { left: x - 5, top: y - 5, opacity, transform: [{ translateX }] }]} />
}

// "Which phone is this?": the parent's phone sends rules to the child's phone,
// which locks an app.
export function RolePicture () {
  const reduce = useReduceMotion()
  const a = useLoop(2600, reduce, 0.5)
  const b = useLoop(2600, reduce, 0.5, 1300)
  const lock = useLoop(2600, reduce, 1)
  const lockScale = lock.interpolate({ inputRange: [0, 0.55, 0.7, 0.8, 1], outputRange: [0, 0, 1.15, 1, 1] })
  const lockOpacity = lock.interpolate({ inputRange: [0, 0.55, 0.7, 1], outputRange: [0, 0, 1, 1] })
  return (
    <Fit h={H_ROLE} label={t('The parent\'s phone sends rules to the child\'s phone, which locks a blocked app')}>
      <Svg width={W} height={H_ROLE}>
        <Rect x={46} y={22} width={68} height={112} rx={12} fill={colors.surface.tintedGreen} stroke={colors.primary} strokeWidth={2} />
        <Rect x={70} y={28} width={20} height={4} rx={2} fill={colors.primary} opacity={0.5} />
        <Path d="M80 52 l18 7 v14 c0 12 -8 20 -18 24 c-10 -4 -18 -12 -18 -24 v-14 z" fill="none" stroke={colors.primaryLight} strokeWidth={2.5} strokeLinejoin="round" />
        <Path d="M72 74 l6 6 l11 -12" fill="none" stroke={colors.primaryLight} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        <Line x1={124} y1={78} x2={218} y2={78} stroke={colors.border} strokeWidth={2} strokeDasharray="3 6" />
        <Rect x={228} y={30} width={60} height={98} rx={11} fill={colors.surface.tintedBlue} stroke={colors.accent} strokeWidth={2} />
        <Rect x={249} y={36} width={18} height={4} rx={2} fill={colors.accent} opacity={0.5} />
        <Rect x={238} y={50} width={16} height={16} rx={4} fill={colors.accent} opacity={0.55} />
        <Rect x={262} y={50} width={16} height={16} rx={4} fill={colors.secondary} opacity={0.75} />
        <Rect x={238} y={74} width={16} height={16} rx={4} fill={colors.primaryLight} opacity={0.55} />
        <Rect x={262} y={74} width={16} height={16} rx={4} fill={colors.accent} opacity={0.35} />
        <Rect x={238} y={98} width={16} height={16} rx={4} fill={colors.secondary} opacity={0.4} />
        <SvgText x={80} y={146} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('Parent')}</SvgText>
        <SvgText x={258} y={146} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('Child')}</SvgText>
      </Svg>
      <TravelDot v={a} x={128} y={78} dist={86} />
      <TravelDot v={b} x={128} y={78} dist={86} hidden={reduce} />
      <Animated.View style={[styles.lock, { left: 260, top: 48, opacity: lockOpacity, transform: [{ scale: lockScale }] }]}>
        <Svg width={20} height={20}>
          <Circle cx={10} cy={10} r={9} fill={colors.surface.base} stroke={colors.error} strokeWidth={2} />
          <Rect x={5} y={9} width={10} height={7} rx={1.5} fill={colors.error} />
          <Path d="M7 9 v-2.5 a3 3 0 0 1 6 0 v2.5" fill="none" stroke={colors.error} strokeWidth={1.6} />
        </Svg>
      </Animated.View>
    </Fit>
  )
}

// Accessibility: a blocked game opens and PearGuard's screen slides over it.
export function BlockPicture () {
  const reduce = useReduceMotion()
  const v = useLoop(4000, reduce, 0.8)
  const gameScale = v.interpolate({ inputRange: [0, 0.35, 0.48, 1], outputRange: [0.2, 0.2, 1, 1] })
  const gameOpacity = v.interpolate({ inputRange: [0, 0.35, 0.48, 1], outputRange: [0, 0, 1, 1] })
  const blockY = v.interpolate({ inputRange: [0, 0.55, 0.7, 0.92, 1], outputRange: [130, 130, 0, 0, 130] })
  return (
    <Fit h={H} label={t('A blocked game is opened, and PearGuard\'s screen slides over it')}>
      <Svg width={W} height={H}>
        <Rect x={116} y={14} width={110} height={166} rx={16} fill={colors.surface.tintedBlue} stroke={colors.accent} strokeWidth={2} />
        <Rect x={161} y={20} width={20} height={4} rx={2} fill={colors.accent} opacity={0.5} />
        <Rect x={132} y={40} width={22} height={22} rx={6} fill={colors.accent} opacity={0.5} />
        <Rect x={160} y={40} width={22} height={22} rx={6} fill={colors.primaryLight} opacity={0.5} />
        <Rect x={188} y={40} width={22} height={22} rx={6} fill={colors.secondary} />
        <Rect x={132} y={70} width={22} height={22} rx={6} fill={colors.primaryLight} opacity={0.35} />
        <Rect x={160} y={70} width={22} height={22} rx={6} fill={colors.accent} opacity={0.35} />
      </Svg>
      {/* The phone's screen: the game opens in it, then the block screen covers it. */}
      <View style={styles.screen}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.secondary, opacity: gameOpacity, transform: [{ scale: gameScale }] }]} />
        <Animated.View style={[styles.block, { transform: [{ translateY: blockY }] }]}>
          <Svg width={98} height={130}>
            <Path d="M49 22 l16 6 v12 c0 11 -7 18 -16 21 c-9 -3 -16 -10 -16 -21 v-12 z" fill="none" stroke={colors.primaryLight} strokeWidth={2.5} strokeLinejoin="round" />
            <Rect x={18} y={74} width={62} height={7} rx={3.5} fill={colors.primaryLight} opacity={0.6} />
            <Rect x={26} y={88} width={46} height={18} rx={9} fill={colors.primary} />
          </Svg>
        </Animated.View>
      </View>
    </Fit>
  )
}

// Usage access: a clock ticks while time in each app fills up to a limit.
export function UsagePicture () {
  const reduce = useReduceMotion()
  const v = useLoop(5000, reduce, 1)
  const spin = v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const grow = v.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1] })
  const limit = v.interpolate({ inputRange: [0, 0.55, 0.65, 1], outputRange: [0, 0, 1, 1] })
  const bars = [
    { y: 40, w: 150, color: colors.secondary },
    { y: 80, w: 96, color: colors.primaryLight },
    { y: 120, w: 190, color: colors.accent },
  ]
  return (
    <Fit h={H} label={t('A clock ticks while time in each app adds up, and one app reaches its daily limit')}>
      <Svg width={W} height={H}>
        <Circle cx={46} cy={70} r={28} fill={colors.surface.base} stroke={colors.accent} strokeWidth={2.5} />
        <Circle cx={46} cy={70} r={3} fill={colors.accent} />
        {bars.map((b) => (
          <Rect key={b.y} x={96} y={b.y - 4} width={20} height={20} rx={5} fill={b.color} />
        ))}
        {bars.map((b) => (
          <Rect key={'t' + b.y} x={124} y={b.y} width={190} height={12} rx={6} fill={colors.surface.elevated} />
        ))}
      </Svg>
      <Animated.View style={[styles.hand, { transform: [{ rotate: spin }] }]}>
        <View style={styles.handLine} />
      </Animated.View>
      {bars.map((b) => (
        // Scale from the left edge: shift by half the width as it grows.
        <Animated.View key={'f' + b.y} style={{
          position: 'absolute', left: 124, top: b.y, width: b.w, height: 12, borderRadius: 6, backgroundColor: b.color,
          transform: [{ translateX: grow.interpolate({ inputRange: [0, 1], outputRange: [-b.w / 2, 0] }) }, { scaleX: grow }],
        }} />
      ))}
      <Animated.View style={[styles.limitPill, { opacity: limit }]}>
        <Animated.Text style={styles.limitText}>{t('Time\'s up for today')}</Animated.Text>
      </Animated.View>
    </Fit>
  )
}

// Device Admin: uninstalling PearGuard is locked, and the parent hears of an attempt.
export function KeepPicture () {
  const reduce = useReduceMotion()
  const a = useLoop(2600, reduce, 0.5)
  const lock = useLoop(2600, reduce, 1)
  const lockScale = lock.interpolate({ inputRange: [0, 0.2, 0.35, 0.45, 1], outputRange: [0, 0, 1.15, 1, 1] })
  const lockOpacity = lock.interpolate({ inputRange: [0, 0.2, 0.35, 1], outputRange: [0, 0, 1, 1] })
  return (
    <Fit h={H} label={t('Uninstalling PearGuard on the child\'s phone is locked, and the parent\'s phone gets an alert')}>
      <Svg width={W} height={H}>
        <Line x1={100} y1={88} x2={200} y2={88} stroke={colors.border} strokeWidth={2} strokeDasharray="3 6" />
        <Rect x={32} y={34} width={60} height={98} rx={11} fill={colors.surface.tintedGreen} stroke={colors.primary} strokeWidth={2} />
        <Rect x={53} y={40} width={18} height={4} rx={2} fill={colors.primary} opacity={0.5} />
        <Rect x={41} y={58} width={42} height={22} rx={5} fill={colors.surface.tintedRed} stroke={colors.error} strokeWidth={1.5} />
        <Rect x={47} y={66} width={30} height={5} rx={2.5} fill={colors.error} />
        <Rect x={42} y={92} width={40} height={6} rx={3} fill={colors.primaryLight} opacity={0.6} />
        <Rect x={46} y={104} width={32} height={6} rx={3} fill={colors.primaryLight} opacity={0.35} />
        <Rect x={208} y={20} width={92} height={144} rx={14} fill={colors.surface.tintedBlue} stroke={colors.accent} strokeWidth={2} />
        <Rect x={241} y={27} width={26} height={4} rx={2} fill={colors.accent} opacity={0.5} />
        <Rect x={234} y={46} width={40} height={40} rx={10} fill={colors.surface.base} stroke={colors.primary} strokeWidth={2} />
        <Path d="M254 54 l11 4 v8 c0 7 -5 11 -11 14 c-6 -3 -11 -7 -11 -14 v-8 z" fill="none" stroke={colors.primaryLight} strokeWidth={2} strokeLinejoin="round" />
        <Rect x={219} y={112} width={70} height={26} rx={13} fill={colors.surface.elevated} stroke={colors.border} strokeWidth={1.5} />
        <SvgText x={254} y={129} fill={colors.text.muted} fontSize={11} textAnchor="middle">{t('Uninstall')}</SvgText>
        <SvgText x={62} y={152} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('Parent\'s phone')}</SvgText>
        <SvgText x={254} y={182} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('Child\'s phone')}</SvgText>
      </Svg>
      <TravelDot v={a} x={196} y={88} dist={-90} />
      <Animated.View style={[styles.lock, { left: 279, top: 102, opacity: lockOpacity, transform: [{ scale: lockScale }] }]}>
        <Svg width={20} height={20}>
          <Circle cx={10} cy={10} r={9} fill={colors.surface.base} stroke={colors.primaryLight} strokeWidth={2} />
          <Rect x={5} y={9} width={10} height={7} rx={1.5} fill={colors.primaryLight} />
          <Path d="M7 9 v-2.5 a3 3 0 0 1 6 0 v2.5" fill="none" stroke={colors.primaryLight} strokeWidth={1.6} />
        </Svg>
      </Animated.View>
    </Fit>
  )
}

// Background running: the phone sleeps in a school bag and still sends updates.
export function SleepPicture () {
  const reduce = useReduceMotion()
  const a = useLoop(2400, reduce, 0.5)
  const b = useLoop(2400, reduce, 0.5, 1200)
  const z1 = useLoop(3000, reduce, 0.4)
  const z2 = useLoop(3000, reduce, 0.4, 1000)
  const z = (v: Animated.Value, size: number, hidden: boolean) => (
    <Animated.Text style={[styles.z, { fontSize: size, opacity: hidden ? 0 : v.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 0] }),
      transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, 14] }) }, { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -26] }) }] }]}>z</Animated.Text>
  )
  return (
    <Fit h={H} label={t('The child\'s phone sleeps in a school bag and still sends updates to the parent\'s phone')}>
      <Svg width={W} height={H}>
        <Line x1={88} y1={78} x2={226} y2={78} stroke={colors.border} strokeWidth={2} strokeDasharray="3 6" />
        <Path d="M236 70 v-10 a10 10 0 0 1 10 -10 h28 a10 10 0 0 1 10 10 v10" fill="none" stroke={colors.text.secondary} strokeWidth={2} />
        <Rect x={238} y={44} width={44} height={66} rx={8} fill={colors.surface.tintedBlue} stroke={colors.accent} strokeWidth={2} />
        <Path d="M266 62 a10 10 0 1 1 -8 -13 a8 8 0 0 0 8 13 z" fill={colors.accent} opacity={0.8} />
        <Rect x={204} y={96} width={112} height={74} rx={10} fill={colors.surface.elevated} stroke={colors.text.secondary} strokeWidth={2} />
        <Rect x={232} y={118} width={56} height={10} rx={5} fill={colors.border} />
        <Rect x={24} y={34} width={60} height={98} rx={11} fill={colors.surface.tintedGreen} stroke={colors.primary} strokeWidth={2} />
        <Rect x={45} y={40} width={18} height={4} rx={2} fill={colors.primary} opacity={0.5} />
        <Circle cx={54} cy={70} r={12} fill={colors.primary} opacity={0.6} />
        <Path d="M48 70 l4 4 l8 -9" fill="none" stroke={colors.text.primary} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        <Rect x={34} y={92} width={40} height={6} rx={3} fill={colors.primaryLight} opacity={0.6} />
        <Rect x={38} y={104} width={32} height={6} rx={3} fill={colors.primaryLight} opacity={0.35} />
        <SvgText x={54} y={152} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('Parent\'s phone')}</SvgText>
        <SvgText x={260} y={184} fill={colors.text.secondary} fontSize={11} textAnchor="middle">{t('In a bag')}</SvgText>
      </Svg>
      <TravelDot v={a} x={222} y={78} dist={-118} />
      <TravelDot v={b} x={222} y={78} dist={-118} hidden={reduce} />
      <View style={styles.zs}>
        {z(z1, 14, false)}
        {z(z2, 11, reduce)}
      </View>
    </Fit>
  )
}

const styles = StyleSheet.create({
  card:      { width: W, backgroundColor: colors.surface.card, borderRadius: radius.xl, overflow: 'hidden' },
  dot:       { position: 'absolute', width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primaryLight },
  lock:      { position: 'absolute', width: 20, height: 20 },
  screen:    { position: 'absolute', left: 122, top: 30, width: 98, height: 144, overflow: 'hidden', borderRadius: 4 },
  block:     { position: 'absolute', left: 0, top: 14, width: 98, height: 130, borderRadius: 10, backgroundColor: colors.surface.tintedGreen },
  hand:      { position: 'absolute', left: 46 - 20, top: 70 - 20, width: 40, height: 40, alignItems: 'center' },
  handLine:  { width: 2.5, height: 20, borderRadius: 1.25, backgroundColor: colors.accent },
  limitPill: { position: 'absolute', left: 226, top: 146, paddingHorizontal: 10, height: 24, borderRadius: 12, justifyContent: 'center', backgroundColor: colors.surface.tintedRed, borderWidth: 1.5, borderColor: colors.error },
  limitText: { color: colors.text.primary, fontSize: 11 },
  zs:        { position: 'absolute', left: 288, top: 26, width: 30, height: 30 },
  z:         { position: 'absolute', left: 0, top: 0, color: colors.accent, fontWeight: '700' },
})
