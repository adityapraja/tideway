import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateRepoUrl, validateSlug } from "./validation.js";

describe("validateSlug", () => {
  it("accepts valid DNS-safe lowercase slugs", () => {
    for (const slug of ["abc", "my-blog", "app-123", "a".repeat(40)]) {
      const res = validateSlug(slug);
      assert.equal(res.valid, true, `Expected "${slug}" to be valid`);
      if (res.valid) assert.equal(res.slug, slug);
    }
  });

  it("rejects empty, uppercase, invalid chars, length, hyphens, and reserved words", () => {
    assert.deepEqual(validateSlug("").valid, false);
    assert.equal((validateSlug("") as { code: string }).code, "EMPTY");

    assert.equal(
      (validateSlug("MyApp") as { code: string }).code,
      "CONTAINS_UPPERCASE"
    );
    assert.equal(
      (validateSlug("my_app") as { code: string }).code,
      "INVALID_CHARACTERS"
    );
    assert.equal(
      (validateSlug("my app") as { code: string }).code,
      "INVALID_CHARACTERS"
    );
    assert.equal(
      (validateSlug("ab") as { code: string }).code,
      "TOO_SHORT"
    );
    assert.equal(
      (validateSlug("a".repeat(41)) as { code: string }).code,
      "TOO_LONG"
    );
    assert.equal(
      (validateSlug("-app") as { code: string }).code,
      "LEADING_OR_TRAILING_HYPHEN"
    );
    assert.equal(
      (validateSlug("app-") as { code: string }).code,
      "LEADING_OR_TRAILING_HYPHEN"
    );
    assert.equal(
      (validateSlug("my--app") as { code: string }).code,
      "CONSECUTIVE_HYPHENS"
    );
    assert.equal(
      (validateSlug("tideway") as { code: string }).code,
      "RESERVED_SLUG"
    );
    assert.equal(
      (validateSlug("api") as { code: string }).code,
      "RESERVED_SLUG"
    );
  });
});

describe("validateRepoUrl", () => {
  it("accepts valid HTTPS GitHub repo URLs and normalizes trailing .git or /", () => {
    const plain = validateRepoUrl("https://github.com/octocat/hello-world");
    assert.equal(plain.valid, true);
    if (plain.valid) {
      assert.equal(plain.repoUrl, "https://github.com/octocat/hello-world");
      assert.equal(plain.owner, "octocat");
      assert.equal(plain.repo, "hello-world");
    }

    const withGit = validateRepoUrl(
      "https://github.com/octocat/hello-world.git"
    );
    assert.equal(withGit.valid, true);
    if (withGit.valid) {
      assert.equal(withGit.repoUrl, "https://github.com/octocat/hello-world");
    }

    const withSlash = validateRepoUrl(
      "https://github.com/octocat/hello-world/"
    );
    assert.equal(withSlash.valid, true);
  });

  it("blocks local paths, unsafe protocols, other hosts, credentials, and injection", () => {
    const cases: Array<[string, string]> = [
      ["", "EMPTY"],
      ["/etc/passwd", "INVALID_URL"],
      ["file:///etc/passwd", "UNSUPPORTED_PROTOCOL"],
      ["http://github.com/octocat/hello", "UNSUPPORTED_PROTOCOL"],
      ["ssh://git@github.com/octocat/hello.git", "UNSUPPORTED_PROTOCOL"],
      ["ext::sh -c id", "INVALID_URL"],
      ["ext::id", "UNSUPPORTED_PROTOCOL"],
      ["https://evil.com/octocat/hello", "UNSUPPORTED_HOST"],
      ["https://github.com.evil.com/octocat/hello", "UNSUPPORTED_HOST"],
      ["https://github.com:8443/octocat/hello", "UNSUPPORTED_HOST"],
      ["https://user:pass@github.com/octocat/hello", "CREDENTIALS_NOT_ALLOWED"],
      ["https://github.com/octocat/hello?ref=main", "QUERY_OR_HASH_NOT_ALLOWED"],
      ["https://github.com/octocat/hello#readme", "QUERY_OR_HASH_NOT_ALLOWED"],
      ["https://github.com/octocat/hello/extra", "INVALID_REPO_PATH"],
      ["https://github.com/-option/hello", "INVALID_REPO_PATH"],
      ["https://github.com/octocat/-option", "INVALID_REPO_PATH"],
      ["https://github.com/octocat/..", "INVALID_REPO_PATH"],
      ["https://github.com/octocat/hello;rm -rf /", "INVALID_URL"],
    ];

    for (const [url, expectedCode] of cases) {
      const res = validateRepoUrl(url);
      assert.equal(res.valid, false, `Expected "${url}" to be rejected`);
      if (!res.valid) {
        assert.equal(res.code, expectedCode, `Wrong code for "${url}"`);
      }
    }
  });
});
