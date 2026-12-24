# Shedloop design

Scene: a player on a stool, instrument in hand, one to two metres from the screen, in a dim spare room at night or a bright
teaching studio by day. Hands are busy, so targets are generous where the foot or a quick stab lands, and dense elsewhere.

**Idea: a rehearsal room amp.** The window is one amp. The *cabinet* (tolex) holds the song list, the *grille cloth* holds the
waveform, and the *control plate* along the bottom holds knobs and switches. Nothing floats, nothing is a card.

## Two finishes, not one inverted

| | Dark: "Black panel" | Light: "Blonde" |
|---|---|---|
| Tolex (window, song list) | warm black `#191715` | blonde `#dccfb2` |
| Grille (waveform) | black-brown cloth `#100f0d` | oxblood cloth `#351618` |
| Plate (controls) | black enamel `#221f1c`, cream print | brushed brass-cream `#ece3cb`, black print |
| Piping | cream `#e4d9bd` | cream-white `#fbf6e8` with a brown shadow line |
| Accent metal | brass `#c79a4b` | brass `#85601d` |
| Pilot jewel | ruby `#ff4a3d` | ruby `#c5281f` |

The grille stays dark in both finishes, as on a real blonde amp. Stems and cables therefore have one set of colours.

Colour roles: ruby = sound is running, or recording. Brass = the current choice and focus. Nothing else uses them.
Stems: voice `#f0b9a0`, drums `#e6d38a`, bass `#9fc6a4`, other `#a9bfdd`: pale chalk colours, like marker on masking tape.

## Type

Red Hat Text for words, Red Hat Mono for times, tempo, cents and typed values (measurements, so digits line up).
11 / 12 / 13 / 15 / 20 px. Weights 400, 500, 650. Plate labels are 11 px in sentence case; no spaced capitals.

## Measures

4 px grid. Controls 28 px, transport 40 px. Radii: 3 px switches, 6 px plates and dialogs, round for knobs and jacks only.
Depth comes from piping lines and one soft drop shadow under dialogs. No glass, no glow except the lit jewel.

## Parts

- **Knob:** a black skirted knob with a cream pointer and 0 to 10 style ticks. Drag, wheel, arrow keys, Home, double-click to
  reset, and a typed value underneath.
- **Switch:** a metal bat toggle for on and off things (metronome, count-in, trainer).
- **Jewel:** faceted pilot light. Off, lit (playing), blinking (recording, or slow blink for count-in).
- **Tape label:** song sections, written on masking tape above the grille.

## Signature: the patch cable

A loop is a cable plugged into two jacks on the waveform. Its slack hangs between the start and the end. Drag a plug to move that
end. The active loop's cable is thick and coloured, with both plugs lit; other loops are thin and dimmed. Nested loops hang at
different depths, so the outer loop's cable passes below the inner one's. A bead of light travels along the active cable with the
playhead, so the cable shows how much of the loop is left.

## The coach: one road, one voice

The coach is the heart of the app, so it sits where the eye already is, not on a page of its own.

- **The road** is a lane under the waveform, lined up with the bars. Each passage is a box that fills with brass as its clean speed
  nears the goal: an empty box is new, a part-filled one shows its best speed, a full one with a tick is learned. The three places
  likely to take longest say "hard" before the first try. Fill, text and tick all say the same, so colour is never needed.
- **The deck** replaces the cables while the coach runs. It is read from two metres: the speed in the largest figures of the app, one
  sentence about what to do now, one box per bar, and two answers, Clean and Again. Bars that slipped are marked with a cross and a
  word, not only a colour.
- **Sentences, not scores.** "Bar 11 slipped. Same speed again." A percentage for playing would claim more than the ear can know.
- **Every verdict can be corrected**, and with listening off the player gives it. The microphone is never on by default.
- **Songs in progress** on the Practice page leads with what is due for a check today.

## Contrast themes, large text and small windows

With a Windows contrast theme the leather texture goes, the player's own colours take over, and chosen items use the system's
highlight. The grille stays black, because the sound drawn on it only reads on black. When the window gets very low, the chord lane
and the road give way before the waveform does. Lanes with many small buttons are one Tab stop, walked with the arrow keys. Targets
are at least 24 px; plugs may stand closer together because the music decides their place, and their times can be typed instead.

## Motion

140 ms for switches and menus, 200 ms when a cable is plugged in or pulled out. Transport, seeking and nudging never animate.
With reduced motion the cable simply appears.
