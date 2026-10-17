<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture
- NeuroSense-X runs fully in the browser (no backend): state in `src/lib/nsx/store.ts`, experiments/datasets in IndexedDB, settings in localStorage — keeps the app usable offline and lets a FastAPI backend be added later.
- All signal math lives in `src/lib/nsx/dsp.ts` with tests in `dsp.test.ts` — single, verifiable source for scientific calculations.
- Raw samples are stored in g and never mutated; processing always derives copies — preserves raw data integrity.
- Charts use ECharts loaded lazily in the browser (`EChart.tsx`) — avoids SSR issues and gives zoom/pan/PNG export.
