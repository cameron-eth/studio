# Handoff notes

You're taking over work on "Studio", a local live-production desk. Repo: github.com/cameron-eth/studio. The app is in the `studio/` subfolder. Recent work is on branch `claude/youthful-dirac-7yehc2`. Check it out and pull first. No PR has been opened, so ask before merging to main or opening one.

## What it is
Plain Node 22 with no dependencies (server.mjs) and plain HTML/CSS/JS modules in public/. There is no build step and no framework. The look copies shadcn's zinc dark theme in plain CSS. Keep it that way unless asked otherwise.
- The producer desk is served at http://127.0.0.1:4173. It only answers on this machine (host check).
- The guest server on port 4174 serves only the camera page (/guest) and the scorekeeper page (/score). `npm run share` exposes it through a cloudflared tunnel. Never tunnel 4173.
- Video and audio go through LiveKit Cloud. Credentials are in the git-ignored .env (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET). The server signs tokens itself (HS256). Invites are per-role secrets that change on every server restart.
- Recording happens in the desk browser: the Program canvas plus the mixed audio go through MediaRecorder and are written as WebM to a file the user picks (File System Access API). Use desktop Chrome or Edge.

## Files (studio/public)
- app.js: the desk. Program/Preview canvas drawing (drawShot draws single sources, PiP, split, the slate, name tags, the score bug and on-mic tags), source cards, keyboard (1–9 cue, Space take), Web Audio mixer, tally sent through producer participant attributes, recording, pop-out and fullscreen, layout and name-tag dialogs, scoreboard polling.
- scenes.js: shows/sources, output formats (16:9 at 1280x720, 9:16 at 720x1280), per-camera transforms (rotate/mirror/fit/fill).
- layouts.js: pipBox, splitRegions, layout and graphics normalization, onMicSources, drawNameTag, drawOnMic.
- scoreboard.js: authoritative scoreboard state, applyScoreOp (ops: score, team, period, possession, show, reset-scores, clock start/stop/reset/set/adjust/direction), clockValue, formatClock, restoreScoreboard, drawScorebug.
- score-ui.js: the shared score controls used by both the desk panel and score.html. Score buttons are +7 (wide), +1, +2, plus −1 and a 20s Undo. Big Start/Stop, ±1s/±10s, Reset, period ‹ ›, Show on stream switches, and a collapsed "Teams and clock setup". It uses a container query: three columns at 860px and wider, a phone layout below that.
- score.html / score.js: the scorekeeper phone page. Polls /api/score every second and sends the invite in the X-Studio-Invite header.
- guest.html / guest.js: the camera operator's viewfinder, with tally, mic meter, camera flip, wake lock and a rotate hint.
- slate.js: the editable Be right back slate. record.js: recording, fader math, ProgramAudio. signals.js: tally encoding and meters.
- server.mjs: static file maps per server (deskFiles, guestFiles, common), /api/config, /api/token, /api/score (scorekeeper invite needed on the guest port; `restore` only allowed from the desk).
- test/studio.test.mjs: node:test tests. Run `npm test`.

## Settings saved in the desk browser (localStorage)
studio-preset-v2, studio-format-v1, studio-mix-v1, studio-slate-v1 (+ studio-slate-image-v1-<show>), studio-transforms-v1, studio-layouts-v1, studio-graphics-v1, studio-score-v1. The scoreboard lives in server memory. If the server restarts, the desk puts back the last saved score with the clock stopped.

## Not yet tested for real
Everything so far was checked in a cloud sandbox with a fake LiveKit SDK and headless Chromium. Test with real hardware first, then fix what breaks:
1. `npm run dev`, open the desk, bring in 2–3 real phones as cameras (npm run share, then Guest invites) and a desktop tab. Check tally, the mixer meters, mute/solo, and the camera orientation controls.
2. Layouts: make a PiP (try every corner and size) and a side-by-side, then take each live in both 16:9 and 9:16. Turn on name tags and an on-mic tag for Commentary.
3. Scoreboard: open the Scorekeeper link on a real iPhone in Safari. Check that taps feel instant, there's no zoom on double-tap, the Undo button, and that the clock stays in sync with the desk. Check the score bug on Program, and that it moves out of the way of a top-corner PiP.
4. Record 5+ minutes in 16:9 with switching, layouts and the score bug. Confirm the WebM plays back with audio and the overlays are in it.
5. Restart the server mid-game. The desk should restore the score, and the old scorekeeper link should be refused.

## Ground rules
- Keep it dependency-free, with plain JS modules. Run `npm test` before every commit and add tests for new logic in the pure modules (scoreboard.js, layouts.js, scenes.js, record.js).
- Look at real UI changes in a browser at desktop width and at phone width (390px) before calling them done.
- Commit on the branch with clear messages. Ask before pushing to main.
- The README documents every feature. Keep it current.
