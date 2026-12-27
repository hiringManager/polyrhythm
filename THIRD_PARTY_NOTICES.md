# Third-party notices

This project bundles no third-party audio recordings, fonts, icons or runtime libraries. There are no runtime dependencies on third-party servers.

## Audio

- **All drum sounds are synthesized at runtime** with the Web Audio API (oscillators, filtered noise from a deterministic in-code noise buffer, and plain velocity envelopes). No recordings are included.
- The optional practice drone, the generated room impulse, stereo voice placement and the master bus graph are synthesized in code as well.
- All authored meters and grooves are original to this project.

## Original assets

- `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png` — original project artwork, no third-party trademarks.
- `public/manifest.webmanifest`, the generated service worker and all HTML/CSS/TypeScript code — original to this project.

## Development-only tools (not shipped)

- Vite, TypeScript, Vitest and `@types/node` — MIT / Apache-2.0 / BSD-style licenses; used for local development and the GitHub Actions build only.
