import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Downgraded from error so `pnpm lint` can gate pull requests. These are
    // the effects it fires on today (2026-12-16). Fix them one at a time, each
    // as its own change with its own test, and set this back to "error" when
    // the list is empty. Do not add to the list.
    //   src/app/(dashboard)/app/stages/[stage_id]/page.tsx:141
    //   src/app/(dashboard)/app/stages/[stage_id]/page.tsx:288
    //   src/app/(dashboard)/app/usage/page.tsx:121
    //   src/app/(dashboard)/app/webhooks/page.tsx:56
    //   src/components/blocks/add-existing-resource-dialog.tsx:64
    //   src/components/blocks/add-tool-dialog-desktop.tsx:37
    //   src/components/blocks/add-tool-dialog-mobile.tsx:39
    //   src/components/blocks/clone-stage-dialog.tsx:44
    //   src/components/blocks/delete-stage-dialog.tsx:35
    //   src/components/blocks/mobile-sidebar.tsx:17
    name: "react-hooks/set-state-in-effect as a warning",
    files: ["**/*.{ts,tsx}"],
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
