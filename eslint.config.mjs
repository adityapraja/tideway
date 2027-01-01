import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/out/**",
      "**/coverage/**",
      "apps/dashboard/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Node.js globals for plain ESM scripts under infra/ (e.g., migrate.mjs).
  {
    files: ["infra/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
      },
    },
  },

  // Boundary rule (ADR-001): apps may import from @tideway/shared, NEVER from each other.
  {
    files: ["apps/api/**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@tideway/worker*", "@tideway/dashboard*", "dashboard", "../worker*", "../../worker*", "../dashboard*", "../../dashboard*", "**/apps/worker/**", "**/apps/dashboard/**"],
              message: "Boundary violation: apps/api must not import from other apps. Move shared code to packages/shared.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/worker/**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@tideway/api*", "@tideway/dashboard*", "dashboard", "../api*", "../../api*", "../dashboard*", "../../dashboard*", "**/apps/api/**", "**/apps/dashboard/**"],
              message: "Boundary violation: apps/worker must not import from other apps. Move shared code to packages/shared.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/dashboard/**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@tideway/api*", "@tideway/worker*", "../api*", "../../api*", "../worker*", "../../worker*", "**/apps/api/**", "**/apps/worker/**"],
              message: "Boundary violation: apps/dashboard must not import from other apps. Move shared code to packages/shared.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/shared/**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@tideway/api*", "@tideway/worker*", "@tideway/dashboard*", "dashboard", "**/apps/**"],
              message: "Boundary violation: packages/shared must never import from any app.",
            },
          ],
        },
      ],
    },
  },
];
