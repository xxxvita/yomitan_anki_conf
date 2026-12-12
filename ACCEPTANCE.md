# Extension acceptance

Read this at task start with AGENTS.md, the current handoff and the owner's global workflow. Recall MCP Memory for `yomitan_phrases` and relevant legacy `src` records. If the service is unavailable, record the gap and verify against local sources.

## Required checks

1. Record the worktree, comparison base, scope, user scenarios and edge cases. Reproduce nontrivial defects with failing tests. Before committing substantial changes, have independent reviewers challenge the candidate diff. Verify and fix findings.
2. After **every** commit, including fixes, documentation and tooling, assign multiple independent Codex agents in parallel. Give each the base, exact commit, relevant files, critical claims and failure cases. Require actual tests on that revision and a read-only review. Check instructions and outputs directly for non-code changes. Record commands, results, evidence and findings with severity, location, reproduction and proposed fix.
3. Once the final commit passes, start a **separate** independent acceptance round. Exercise the built product or deliverable on that exact revision. For UI changes use isolated browser profiles, real interactions, desktop and narrow layouts, saved state, console, network and screenshots. Disclose fixtures and unavailable services.
4. Reproduce each finding. Fix confirmed defects with regression coverage and repeat step 2 after each fix commit. Repeat step 3 on the corrected final revision. Keep acceptance pending if a required check is blocked. Never substitute self-review, earlier runs or unit tests for independent acceptance.
5. Keep a local task record under `builds/` with the base, tested SHA, agents, results, evidence, remaining issues and rechecks. Keep personal data and credentials out of Git and shared memory. Local acceptance does not authorize publication or deployment.

## English pitfalls

- Test from a clean checkout of the selected SHA with Node >=22.13 and installed dependencies. Run `npm test`, `python3 scripts/test_traps_assets.py` and `npm run build -- --target chrome`. Check packaging as described in docs/deploy/provisioning-dictionary.md. Rebuild both archives from the supplied bilingual JSONL and check hashes, paired IDs, schema and links. Use dry-run publishing only. Verify the optional manifest is last and the regular prefix is unchanged.
- Use the built extension with a local R2 fixture. Check a fresh installation and an existing profile upgrade with the regular pair installed. Exercise unavailable and corrupt downloads, retry, interruption, title settings, master switch, persistence and lookup. Verify the optional pair updates independently. Keep user profiles untouched.
- With the full dictionaries verify exact and inflected lookup, both dictionary orders, revision mismatches, translation hidden, revealed and blurred, and Anki template data. Shift-hover a word and a multiword expression. Check both article columns and their timed links, and click the separate Examples button. Compare its query and results with the examples embedded in the article. Record which services were simulated and any content or coverage gaps.
