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

## Record

Select a source, then **Take live** to move it from Preview to Program. Recording follows Program, while the audio mixer is independent of the current shot. Commentary audio is on by default. Unmute other channels when you want them in the mix. **Monitor audio** controls what you hear locally without changing the recording.

Choose **16:9** (1280 × 720, default) or **9:16** (720 × 1280) in the Format menu before recording. Studio remembers your last choice. Inputs are fit without cropping, so a landscape feed will have space above and below it in portrait output. Click **Record** and choose where to save the WebM. Keep the producer tab visible and the Mac awake while recording. Click **Stop recording** and wait for confirmation before closing the tab. Media is written in chunks to the selected file, which the browser commits on stop. There is no YouTube output, cloud recording, or separate recording per source.

Run `npm test` for token, guest-route and recording-pipeline checks.
