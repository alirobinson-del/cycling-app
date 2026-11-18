# Motion, sound and touch spec

Applies to every screen. Mockups: https://claude.ai/artifact/Cd1qy4tdG6KVRc9uem9N7M

## Principles
1. **One orchestrated moment per screen**, tied to the thing that matters on that screen. Everything else moves only in response to a tap.
2. **Rewards stay rare so they keep their meaning.** The everyday cue is a tick. The confirm chime is for decisions, and the three-note "win" is only for real achievements (a PB, a badge, a built plan).
3. **No punishment and no guilt.** Streaks count key sessions by week, so rest days never break them. There are no nagging notifications and no sad sounds.
4. **Motion shows what changed** (a load bar rising, a marker sliding). It isn't decoration.
5. **Psychology used on purpose:**
   - Goal-gradient: show "2 more to the badge", with progress segments.
   - Endowed progress: the streak and the block bar are always visible.
   - Peak-end: the debrief ends on the streak and the next goal, not on the fault.
   - Closure: every action gets a visible tick.

## Orchestrated moments
| Screen | Moment | Timing |
|---|---|---|
| Today | Workout waveform bars grow left to right like a power trace; then the "On your Bolt" tick draws; then the streak chip pulses once | Bars 70 ms stagger, 550 ms each; tick at 1.25 s; pulse at 1.5 s |
| Debrief | Execution ring fills and the number counts up to the score; rep markers slide to their watts; one shine across the PB banner | Ring 1.1 s ease-out cubic; reps 90 ms stagger; shine at 1.4 s |
| Progress | FTP line draws, then the projection line and cone fade in; PB bars grow | Line 0.9 s; projection at 1.1 s; bars 70 ms stagger |
| Coach | Typing dots, then the reply arrives, then the change card follows | Reply about 1.4 s (real latency in the build); card 350 ms later |

## Response motion
- Press: every tappable item scales to 0.96–0.98 on `:active` (120 ms).
- Segmented control: the selected highlight slides with a slight overshoot (`cubic-bezier(.3,1.3,.5,1)`, 280 ms).
- Steppers: the number pops (scale 1.14, 280 ms) and the marker slides; any chart driven by the value transitions its heights over 350 ms.
- Long actions such as "Build my plan" show the real steps in a filling bar, then a tick draws in and the win cue plays.
- Accepting a chat change: the card border turns teal, the tick draws in and the confirm cue plays.

## Sound (Web Audio, synthesised: no audio files)
| Cue | Use | Sound | Haptic |
|---|---|---|---|
| tick | Selections, toggles, chips, steppers | 1760 Hz sine, 30 ms, very quiet | 8 ms |
| confirm | Accepting a change, the first effort rating | G5 to D6, 200 ms | 14 ms |
| win | PB, badge, plan built | E5–G5–C6 arpeggio, 400 ms | 12-50-18 ms pattern |

- Sound has a toggle in the Today header and is **on, but quiet, by default**.
- On iOS, set `navigator.audioSession.type = 'ambient'`. This respects the silent switch and mixes with music or podcasts instead of pausing them.
- Create the AudioContext on the first tap (browser autoplay rules). Never play a sound on page load.
- `navigator.vibrate` works on Android only. iOS Safari has no web haptics, so on iPhone the cues are sound and visual only. A native wrapper would be needed for iPhone haptics. Note it, don't build it.

## Touch and layout rules
- Every touch target is at least 44 × 44 px. Primary buttons are 52–56 px tall.
- Respect safe areas: `env(safe-area-inset-top)` (mocked at 54 px) and the home indicator (bottom nav padding 24 px or more).
- Primary actions sit within thumb reach. Long screens get a sticky bottom action bar (as on plan setup).
- Text is 12 px minimum and body 14–15 px. Inputs are 16 px so iOS doesn't zoom.
- Labels are sentence case, with no all-caps eyebrows and no "A · B · C" strings.
- Numbers use JetBrains Mono for watts and times only.
- Focus is visible (2 px cyan outline). `prefers-reduced-motion` removes all animation and shows final states.
- Pull-to-refresh on Today and Progress triggers an Intervals.icu sync (build stage).
