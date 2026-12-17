import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// ---------------------------------------------------------------------------
// Layer boundaries. The rules and the reasons are in ARCHITECTURE.md
// ("Allowed imports"); this file only enforces them.
//
// Two rule ids carry them, because one rule has one severity per file:
//   - `no-restricted-imports` (ESLint core), error: the boundaries the code
//     already keeps.
//   - `@typescript-eslint/no-restricted-imports` (the same rule, from the
//     plugin eslint-config-next already loads), warning: the one boundary the
//     owner has not decided. Its warning count is the measure.
//
// In flat config a later block REPLACES a rule's options for the files it
// matches, it does not merge them. So every block below carries the complete
// pattern list for its files, and the more specific block comes later.
// ---------------------------------------------------------------------------

const SOURCE = "{ts,tsx}";

/**
 * Imports that reach one of the top-level `src` folders in `dirs`, written
 * with the alias ("@/app/...") or by climbing ("../../app/..."). `except` is
 * one exact alias path (without "@/") that stays allowed.
 */
function into(dirs, message, except) {
  const exception = except ? `(?!${except}$)` : "";
  return {
    regex: `^(@|\\.\\.(/\\.\\.)*)/${exception}(${dirs.join("|")})(/|$)`,
    message,
  };
}

/**
 * For a flat layer folder: every "@/..." import is refused unless the whole
 * path matches one of `allowed` (regex fragments, without "@/"), and so is
 * every "../" import, which would leave the folder unchecked.
 */
function only(allowed, message) {
  return [
    { regex: `^@/(?!(${allowed.join("|")})$)`, message },
    { regex: "^\\.\\./", message: `${message} Use the "@/" alias, not "../".` },
  ];
}

const restrict = (patterns) => ["error", { patterns }];

const NO_APP_FROM_APP = {
  regex: "^@/app(/|$)",
  message:
    "Route files are private to their route: import them by relative path from inside the route, and put shared code in src/components or src/lib. See ARCHITECTURE.md.",
};
const NO_APP =
  "Nothing outside src/app imports from src/app. Move the shared piece to src/components or src/lib. See ARCHITECTURE.md.";
const NO_UI_FROM_LIB =
  "src/lib does not import from src/components or src/app. See ARCHITECTURE.md.";
const UI_ONLY =
  "components/ui may import only components/ui and @/lib/utils. See ARCHITECTURE.md.";
const PRIMITIVES_ONLY =
  "components/primitives may import only components/ui, components/primitives and @/lib/utils. See ARCHITECTURE.md.";
const API_ONLY =
  "lib/api may import only lib/api, @/types and the leaf helpers (lib/utils, lib/constants): never a store, auth, a hook or a component. See ARCHITECTURE.md.";

const UI_ALLOWED = ["components/ui/.+", "lib/utils"];
const PRIMITIVES_ALLOWED = ["components/(ui|primitives)/.+", "lib/utils"];
const API_ALLOWED = ["lib/api/.+", "types/.+", "lib/utils(/.+)?", "lib/constants/.+"];

const boundaries = [
  {
    name: "boundaries/app",
    files: [`src/app/**/*.${SOURCE}`],
    rules: { "no-restricted-imports": restrict([NO_APP_FROM_APP]) },
  },
  {
    name: "boundaries/not-app",
    files: [`src/*.${SOURCE}`, `src/components/**/*.${SOURCE}`, `src/types/**/*.${SOURCE}`],
    rules: { "no-restricted-imports": restrict([into(["app"], NO_APP)]) },
  },
  {
    name: "boundaries/lib",
    files: [`src/lib/**/*.${SOURCE}`],
    rules: {
      "no-restricted-imports": restrict([into(["app", "components"], NO_UI_FROM_LIB)]),
    },
  },
  {
    name: "boundaries/lib-api",
    files: [`src/lib/api/**/*.${SOURCE}`],
    rules: { "no-restricted-imports": restrict(only(API_ALLOWED, API_ONLY)) },
  },
  {
    name: "boundaries/components-ui",
    files: [`src/components/ui/**/*.${SOURCE}`],
    rules: { "no-restricted-imports": restrict(only(UI_ALLOWED, UI_ONLY)) },
  },
  {
    name: "boundaries/components-primitives",
    files: [`src/components/primitives/**/*.${SOURCE}`],
    rules: {
      "no-restricted-imports": restrict(only(PRIMITIVES_ALLOWED, PRIMITIVES_ONLY)),
    },
  },

  // Known exceptions, one file and one import each. Both are listed in the
  // web architecture audit of 2026-12-16 (structure conformance, section 2,
  // rules R2 and R13) and in ARCHITECTURE.md, "Known exceptions". They are
  // here so the rule stays strict for the rest of the layer. Do not add to
  // this list to make a new import pass; when the import is fixed, delete
  // the block.
  {
    // Audit R2: `ui/dialog.tsx` imports `@/lib/aj/panel-inset` (since a5b3728).
    name: "boundaries/exception-ui-dialog",
    files: ["src/components/ui/dialog.tsx"],
    rules: {
      "no-restricted-imports": restrict(
        only([...UI_ALLOWED, "lib/aj/panel-inset"], UI_ONLY),
      ),
    },
  },
  {
    // Audit R13: `tool-builder-store.ts` imports the schema helpers from
    // `@/components/blocks/json-schema-editor` (since 8a5925e).
    name: "boundaries/exception-tool-builder-store",
    files: ["src/lib/stores/tool-builder-store.ts"],
    rules: {
      "no-restricted-imports": restrict([
        into(["app", "components"], NO_UI_FROM_LIB, "components/blocks/json-schema-editor"),
      ]),
    },
  },

  // OPEN decision, so a warning and no allow-list: may a page or a block
  // import a `lib/api` module directly when that resource has no store?
  // `lib/api/errors` (getErrorMessage, getErrorCode, ApiError) is not a data
  // call and is always allowed. See ARCHITECTURE.md, "Proposed, not yet agreed".
  {
    name: "boundaries/open-api-from-pages-and-blocks",
    files: [`src/app/**/*.${SOURCE}`, `src/components/blocks/**/*.${SOURCE}`],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "warn",
        {
          patterns: [
            {
              regex: "^@/lib/api/(?!errors$)",
              message:
                "Pages and blocks read data from a store (use<X>Store) and change it through <x>Actions; they do not import an API module. Whether this is allowed for a resource with no store is an open decision, see ARCHITECTURE.md.",
            },
          ],
        },
      ],
    },
  },

  // Tests may import anything: they mock API modules and reset stores by path.
  {
    name: "boundaries/tests-exempt",
    files: ["**/__tests__/**", "**/*.test.*"],
    rules: {
      "no-restricted-imports": "off",
      "@typescript-eslint/no-restricted-imports": "off",
    },
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaries,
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
