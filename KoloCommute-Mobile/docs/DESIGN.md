# Design notes

**Subject.** A Lagos commuter at a bus door, in sun, one-handed, on patchy data; and a driver who needs a glanceable yes/no. Speed and legibility beat decoration.

**Direction: the danfo.** Flat amber body, hard black stripe, painted-lettering weight. Light-only on purpose (sun glare). The one memorable element is the **Pay screen**: a full-bleed amber screen carrying a white punch-ticket QR with a perforation and countdown. Everything else stays quiet.

| Token | Value | Use |
|---|---|---|
| danfo | `#FFC20E` | the bus: hero, Pay ground, active tab pill |
| stripe | `#000000` | the stripe: band headings, QR ink |
| ink | `#1B1A17` | text, primary buttons |
| pavement | `#E9E8E3` | screen ground |
| paper | `#FFFFFF` | cards, ticket |
| go / stop / wait | `#0A7040` / `#B52A14` / `#7A5C00` | confirmed / failed / settling (always paired with a word, never color alone) |

**Type.** Bricolage Grotesque, one family: 800 for display and numerals (tight tracking), 700 for headings and labels, 500 for body. Sentence case throughout; no all-caps labels.

**Writing.** Say what happens and what to do. Same verb through a flow ("Top up" button, "Top-up received" notice). Errors name the problem and the fix.

**Honesty in the UI.** USDC is the real value; the naira line is labelled "estimate". Demo data is always bannered. A receipt only offers an Explorer link when a real signature exists.

**Motion.** One moment: the paid/collected panel rises and fades in with a haptic. Nothing else animates on its own.

**Accessibility floor.** 56 px primary controls, labelled buttons, status shown as text plus color, `accessibilityLiveRegion` on the driver result, text and status colors meet 4.5:1 on the grounds they sit on (checked).
