# jhfeng.com — 月面漫游

A desktop-first lunar rover experience, served directly at https://jhfeng.com/ through GitHub Pages.

- Drive with WASD, drag or scroll to move the camera, press Space to brake, R to reset and Esc to pause.
- Press P to freeze the scene and hide the controls. Drag to orbit, scroll to zoom and Shift-drag to reframe. Press Enter to download a PNG. P or Esc restores the driving camera.
- Reach the observation point, stop, then return to the lander.
- Driving physics runs at 90 Hz. The rover, suspension and chase camera interpolate between steps. Wheel tracks and dust use the same ground contacts as the suspension.
- Automatic quality tests a lower resolution when the frame rate stays steady but low. It restores clarity if the change has no benefit. Sustained stuttering still reduces quality.
- Only nearby shadow casters enter the local sun map. Camera movement alone reuses the map. Once the scene settles, rendering sleeps until input or a viewport change.
- Small rocks bounce, medium rocks resist pushing and large rocks shift slightly under a hard impact. Rocks in flight keep falling when quality drops.
- A small loading shell loads the scene only on supported desktop-sized, fine-pointer viewports. Distant props are built in stages after the first frame.

## Development

Install dependencies with `npm ci`. Run `npm run check`, `npm run test:moon`, and `npm run build:moon`.

The Moon build bundles `src/moon.js`, versions its asset references, and generates both the root homepage and `/lab/moon/` entry. Serve the repository root with any static HTTP server for local previews.

GitHub Pages publishes `main` at the repository root. `CNAME` retains the custom domain, and `.nojekyll` serves the static assets directly. No server-side renderer, model API, or account is required for visitors. Actual performance depends on the visitor's hardware and browser.

The earlier Orbit experiment remains at `/lab/orbit/`.
