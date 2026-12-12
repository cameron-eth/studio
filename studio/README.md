# Studio

A local producer desk for recording real camera, mic and screen-share feeds in one LiveKit room. Nothing is deployed. Video and audio travel through LiveKit Cloud, while the app runs on your Mac and recordings stay in the file you choose.

## Start

Use desktop Chrome or Edge on the producer computer. The LiveKit dev credentials are already configured in the ignored local .env file.

```sh
cd /Users/cam/Documents/Personal/studio
npm run dev
```

Open http://127.0.0.1:4173. This mode provides invitations for source tabs on the same computer.

## Invite phones and remote guests

Install Cloudflare's tunnel client once, then start Studio in sharing mode (stop any existing Studio process first).

```sh
brew install cloudflared
npm run share
```

Open **Guest invites** after the terminal prints that sharing is ready. Copy a different link for each guest. The HTTPS tunnel only exposes the guest pages and invite redemption, not the producer desk. The tunnel URL and source invites change when you restart. If using your own HTTPS reverse proxy, point it at the guest-only port 4174 and paste its public HTTPS origin into Guest invites. Do not tunnel port 4173.

Phones can open their invite in Safari and tap **Join Studio**, then **Start camera** and optionally **Start mic**. Desktop guests can use the draft source to share a tab. Each invite represents one source slot, so give each device a different slot.

The camera page works as a viewfinder. It lights a red **LIVE** tally when that source is on Program and a blue **ON DECK** tally when it is cued in Preview. It shows **REC** while the desk is recording, plus a mic level meter, signal quality and a front/back camera flip. If the phone is held the wrong way for the output format, it asks the operator to rotate. The screen stays awake while sending. Guests can leave and rejoin with the same link at any time during a Studio session. If a source drops while on Program, the desk says so and the recording keeps going with a placeholder in that slot.

## Record

Select a source (or press 1–9, matching the number on each card), then **Take live** (or Space) to move it from Preview to Program. Double-click a source to take it straight to Program.

The Program monitor is the live recording output. Use its pop-out button to open Program in its own window (drag it to a second screen, double-click for full screen), or the full-screen button to fill this screen. Press Esc to exit full screen.

When a camera is cued in Preview, the buttons in the Preview header set that camera's orientation: rotate it 90° at a time (for a sideways phone or mount), mirror it, and switch between **Fit** (whole image, with bars if the shapes differ) and **Fill** (crop to fill the frame). Fill is handy in 9:16 so landscape phones fill the vertical frame. Each camera keeps its own settings, and they apply everywhere that camera appears, including the recording.

## Layouts and graphics

**New layout** (under Preview) builds a two-source shot that appears as its own card, so you cue and take it like a camera:

- **Picture in picture**: a main source full frame with a second one in a box. Pick the corner and size (small, medium, large). Good for a commentator or an audio-only guest's camera over the game.
- **Side by side**: two sources split down the middle in 16:9, or stacked top and bottom in 9:16. Fill crops each half to fill it; turn it off to see each whole image.

Cue a layout and click **Edit layout** to change or delete it. Each event remembers its layouts (up to 12).

**Name tags** (in Sources) puts a lower-third label on a source whenever it is on screen, alone or inside a layout. Type the name to show (for example the commentator's name) and switch the tag on. The **On mic** switch is for people you hear but do not see: while their audio is in the mix but their video is not on screen, a small "On mic · Name" tag shows in the top corner of the stream. Graphics are drawn into Program, so they are recorded.

## Scoreboard and clock

The **Scoreboard** panel shows both scores, the clock and the period at the top, with a pad of team-colored buttons underneath: a wide **+7** for a touchdown with the extra point, plus **+1** and **+2**. After any score change an **Undo** button (for example "Undo +7 Pilgrims") stays up for 20 seconds, so a mis-tap is one tap to fix; −1 is there for later corrections. **Has ball** marks possession. The clock has one large Start/Stop button, ±1 s and ±10 s nudges, Reset, and ‹ › arrows to step through 1st, 2nd, 3rd, 4th, Half, OT and Final. Switch **Score** and **Clock** under Show on stream to put a score bug on Program. It sits top-left in 16:9 and top-centre in 9:16, and moves out of the way of a picture-in-picture box. Team names and colors, the clock length, counting up or down, a custom period name and resetting the scores are in **Teams and clock setup**, kept out of the way during play. The clock shows tenths under a minute.

A scorekeeper can run it remotely: **Guest invites** has a **Scorekeeper** link (it goes through the same tunnel as camera links). It opens the same controls on a phone, with no camera or LiveKit access. The desk and the scorekeeper see each other's changes within a second, and both can make changes at once. The server keeps the clock, so it stays in sync across devices. If Studio restarts, the desk puts back the last scores with the clock stopped, and the scorekeeper needs a fresh link.

## Slate

**Edit slate** (in Sources) customizes the Break screen for the current event: headline (type your own or pick Be right back, Starting soon, Halftime, Technical difficulties, Thanks for watching), subtitle, a countdown in minutes, and a background color or your own image. Changes show on Program as you type, and **Take slate live** cuts to it. Each event remembers its own slate. Recording follows Program, while the audio mixer is independent of the current shot.

## Audio mixer and recording

The mixer has a strip per channel with a live level meter (green to −12 dB, amber to −6 dB, red above, with peak hold and a clip light), a fader with its gain in dB (double-click to reset), **Mute** and **Solo**. The **Master** strip sets the level going to the recording and meters the final mix. Commentary audio is on by default. Unmute other channels when you want them in the mix. Meters start after your first click on the desk. **Monitor audio** controls what you hear locally. **Solo** plays only the soloed channels in your headphones (pre-fader, so you can check a muted mic) without changing the recording. Mixer settings are remembered.

Choose **16:9** (1280 × 720, default) or **9:16** (720 × 1280) in the Format menu before recording. Studio remembers your last choice. Inputs are fit without cropping, so a landscape feed will have space above and below it in portrait output. Click **Record** and choose where to save the WebM. Keep the producer tab visible and the Mac awake while recording. While recording, Program shows a REC badge with the file name and size written so far. Click **Stop recording** and wait for confirmation before closing the tab. Media is written in chunks to the selected file, which the browser commits on stop. There is no YouTube output, cloud recording, or separate recording per source.

Run `npm test` for token, guest-route, scorekeeper, scoreboard, layout, tally, metering and recording-pipeline checks.
