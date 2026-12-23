---
trigger: glob
globs: '**/src/**/*.ts, **/src/**/*.tsx'
description: TypeScript 7 strictness and Oxlint rules for AssetStudio UI in NgoaLongWeb3D-GameAssets.
---

- Obey `tsconfig.app.json`: `erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, explicit `.ts`/`.tsx` extensions.
- Obey `oxlint --deny-warnings`: zero warnings; `.tsx` exports components only; no hook-return mutations or sync `setState` in `useEffect`.
- Run `pnpm format && pnpm check && pnpm build` before committing or pushing.
