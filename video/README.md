# Evok launch video

A 32-second 1080p launch video made in code with [Remotion](https://www.remotion.dev) (React for video).
Separate from the app in `web/`. Remotion is free for individuals and companies of up to 3 people.

| File | What it is |
|---|---|
| `src/scenes.tsx` | The 9 scenes: hook, logo, swipe, ranking, voice, tasks, search, montage, end card |
| `src/Launch.tsx` | Scene lengths and the transitions between them |
| `src/ui.tsx` | Background, kinetic text, phone and Evok card |
| `src/brand.tsx` | Evok's wordmark and alien, copied unchanged from the app |
| `tools/soundtrack.py` | The original soundtrack (made with numpy, no samples) → `public/soundtrack.wav` |

All names and emails in the video are made up.

## Commands (Windows CMD, inside `video\`)

| Task | Command |
|---|---|
| Install | `npm install` |
| Live preview to edit | `npm run studio` |
| Render the MP4 | `npm run render` (writes `out\evok-launch.mp4`) |
| Remake the music | `python tools\soundtrack.py` (needs `pip install numpy`) |

If you change a scene length in `src/Launch.tsx`, change `SCENES` in `tools/soundtrack.py` too, so the beat still lands on the cuts.
