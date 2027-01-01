import { RESERVED_SLUGS } from "./constants.js";

const RESERVED_SLUG_SET = new Set<string>(RESERVED_SLUGS);

export type SlugErrorCode =
  | "EMPTY"
  | "CONTAINS_UPPERCASE"
  | "TOO_SHORT"
  | "TOO_LONG"
  | "INVALID_CHARACTERS"
  | "LEADING_OR_TRAILING_HYPHEN"
  | "CONSECUTIVE_HYPHENS"
  | "RESERVED_SLUG";

export type SlugValidationResult =
  | { valid: true; slug: string }
  | { valid: false; code: SlugErrorCode; message: string };

// Pure slug validator matching docs/DESIGN.md Section 3.
// Does NOT auto-lowercase: rejects uppercase so URLs stay explicit and predictable.
export function validateSlug(input: string): SlugValidationResult {
  if (input.length === 0) {
    return {
      valid: false,
      code: "EMPTY",
      message: "Slug cannot be empty",
    };
  }

  if (/[A-Z]/.test(input)) {
    return {
      valid: false,
      code: "CONTAINS_UPPERCASE",
      message: "Slug must be lowercase (uppercase letters are not allowed)",
    };
  }

  if (!/^[a-z0-9-]+$/.test(input)) {
    return {
      valid: false,
      code: "INVALID_CHARACTERS",
      message: "Slug may only contain lowercase letters, digits, and hyphens",
    };
  }

  if (input.length < 3) {
    return {
      valid: false,
      code: "TOO_SHORT",
      message: "Slug must be at least 3 characters long",
    };
  }

  if (input.length > 40) {
    return {
      valid: false,
      code: "TOO_LONG",
      message: "Slug must be at most 40 characters long",
    };
  }

  if (input.startsWith("-") || input.endsWith("-")) {
    return {
      valid: false,
      code: "LEADING_OR_TRAILING_HYPHEN",
      message: "Slug cannot start or end with a hyphen",
    };
  }

  if (input.includes("--")) {
    return {
      valid: false,
      code: "CONSECUTIVE_HYPHENS",
      message: "Slug cannot contain consecutive hyphens (--)",
    };
  }

  if (RESERVED_SLUG_SET.has(input)) {
    return {
      valid: false,
      code: "RESERVED_SLUG",
      message: `Slug "${input}" is reserved and cannot be used`,
    };
  }

  return { valid: true, slug: input };
}

export type RepoUrlErrorCode =
  | "EMPTY"
  | "INVALID_URL"
  | "UNSUPPORTED_PROTOCOL"
  | "UNSUPPORTED_HOST"
  | "CREDENTIALS_NOT_ALLOWED"
  | "QUERY_OR_HASH_NOT_ALLOWED"
  | "INVALID_REPO_PATH";

export type RepoUrlValidationResult =
  | { valid: true; repoUrl: string; owner: string; repo: string }
  | { valid: false; code: RepoUrlErrorCode; message: string };

// Strict allowlist for GitHub owner/repo segments (no leading hyphen -> prevents git flag injection).
const GITHUB_OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GITHUB_REPO_REGEX = /^[A-Za-z0-9._-]+$/;

// Pure GitHub repository URL validator (security boundary before worker clones).
// Accepts ONLY https://github.com/<owner>/<repo> (optional trailing .git or /).
export function validateRepoUrl(input: string): RepoUrlValidationResult {
  if (typeof input !== "string" || input.trim().length === 0) {
    return {
      valid: false,
      code: "EMPTY",
      message: "Repository URL cannot be empty",
    };
  }

  const trimmed = input.trim();

  // Reject whitespace or control characters anywhere inside the URL.
  if (/\s/.test(trimmed) || [...trimmed].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127;
  })) {
    return {
      valid: false,
      code: "INVALID_URL",
      message: "Repository URL contains whitespace or control characters",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      code: "INVALID_URL",
      message: "Repository URL is not a valid URL",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      code: "UNSUPPORTED_PROTOCOL",
      message: "Only https:// GitHub repository URLs are supported",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      code: "CREDENTIALS_NOT_ALLOWED",
      message: "Repository URL must not embed credentials",
    };
  }

  if (parsed.hostname.toLowerCase() !== "github.com" || parsed.port !== "") {
    return {
      valid: false,
      code: "UNSUPPORTED_HOST",
      message: "Only github.com repositories are supported",
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      valid: false,
      code: "QUERY_OR_HASH_NOT_ALLOWED",
      message: "Repository URL must not include query parameters or fragments",
    };
  }

  // Strip a single trailing slash before splitting path segments.
  const cleanPath = parsed.pathname.replace(/\/$/, "");
  const segments = cleanPath.split("/").filter(Boolean);

  if (segments.length !== 2) {
    return {
      valid: false,
      code: "INVALID_REPO_PATH",
      message:
        "Repository URL must have the exact form https://github.com/<owner>/<repo>",
    };
  }

  const [owner, rawRepo] = segments;
  const repo = rawRepo.endsWith(".git") ? rawRepo.slice(0, -4) : rawRepo;

  if (
    !GITHUB_OWNER_REGEX.test(owner) ||
    !repo ||
    repo.startsWith("-") ||
    repo === "." ||
    repo === ".." ||
    repo.includes("..") ||
    !GITHUB_REPO_REGEX.test(repo)
  ) {
    return {
      valid: false,
      code: "INVALID_REPO_PATH",
      message: "Repository owner or name contains invalid characters",
    };
  }

  return {
    valid: true,
    repoUrl: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
  };
}
