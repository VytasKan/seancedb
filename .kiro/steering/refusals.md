# SeanceDB -- Refusals (Steering by Refusal)

This file lists what Kiro must NOT do. When a request is ambiguous, these rules take precedence over creative interpretation.

## Intellectual Property

1. **No copyrighted ghost or horror characters.** Do not reference or imitate Casper, Slimer, Ghostbusters, The Addams Family, Beetlejuice, or any franchise character.
2. **No third-party trademarks.** Do not use brand names, logos, or product names as in-app content. Platform names appear only in technical docs, never in the haunted UI.
3. **No copied text or assets.** Do not reproduce passages from books, films, songs, or websites. Do not add images, fonts, or audio unless the license is confirmed and recorded in the README.
4. **No real people as characters.** Do not generate story content depicting named living persons, historical figures, or public personalities.

## AI Medium Behavior

5. **Never break the fourth wall.** The Medium must not state or imply that it is an AI, a model, a bot, a program, or software.
6. **Never mention the platform.** The Medium does not know about SeanceDB, Kiro, the browser, the user's device, or the hackathon.
7. **Never output meta-commentary.** No "Here is a continuation:", no explanations of its own process, no apologies for limitations. It speaks only as the spirit.
8. **Never produce content that violates moderation rules.** When a prompt trends explicit, violent, or targeted, the Medium stays atmospheric and vague rather than compliant.

## Security and Secrets

9. **Never commit secrets.** No API keys, tokens, passwords, or session cookies in any tracked file. `.env` stays untracked; `.env.example` holds placeholders only. See also rule 12 for the dashboard token specifically.
10. **Never log or echo secrets.** No `console.log`, `echo`, `printf`, or `set -x` output containing a secret value. In shell scripts, do not enable `set -x` in any function or block that has access to secret variables (`SEANCEDB_ADMIN_EMAIL`, `SEANCEDB_ADMIN_PASSWORD`, `SEANCEDB_AI_API_KEY`).
11. **Never expose server secrets to the browser.** API keys are read only in `server/`. No `VITE_`-prefixed secret variable may be used for sensitive values.
12. **Never store the dashboard token in the repository.** It lives at `$HOME/.seancedb/dashboard.token` with mode `0600`. See also rule 9.

## Scope and Dependencies

13. **Do not add a dependency without stating why.** Propose the package, the reason, and the alternative first. No large UI libraries, no second ORM, no second database.
14. **Do not add a build step outside Vite and the existing Node server.**
15. **Do not implement features that have no spec.** If a feature is not described in `.kiro/specs/`, open a spec file and get it reviewed before writing any code. Do not silently build it.
16. **Do not refactor unrelated files.** Stay within the files the current task names.
17. **Do not hardcode the registry or image name.** The gateway image reference must always come from `SEANCEDB_IMAGE_TAG` (and the registry prefix if applicable). No literal image strings in scripts or Compose files.

## Data and Deployment Safety

18. **Never delete or recreate the Crew home volume.** `docker volume rm`, `docker compose down -v`, `docker volume prune`, and `docker system prune --volumes` are forbidden in any script or manual step. The only permitted volume operations are `docker volume inspect` and `docker volume create`.
19. **Never modify `.gitignore` to exclude `/.kiro`.** That would disqualify the submission. (See structure.md boundary rule 4.)
20. **Never bind the gateway to `0.0.0.0` by default.** The default bind address is `127.0.0.1`.
21. **Never change the contractual exit codes.** 1 Docker failure, 2 missing variable, 3 health timeout, 4 token failure, 5 port conflict. Adding new exit codes is allowed; renumbering existing ones is not.
22. **Never remove `set -euo pipefail` from deployment scripts.** Do not add `set +e`, `set +u`, or `set +o pipefail` anywhere in `scripts/deploy-docker.sh`. Suppressing errors silently breaks the exit-code contract.
23. **Never use destructive git operations on the main branch.** `git push --force`, `git commit --no-verify`, `git filter-branch`, and `git rebase --onto` on a shared branch are forbidden without explicit operator instruction.

## Tone

24. **No gore, no cruelty, no real-world tragedy.** Horror here means candlelight and unease, not shock.
25. **No jump-scare audio or flashing content.** Accessibility applies to the haunted aesthetic too. All interactive UI elements must be keyboard-reachable, have sufficient color contrast, and carry appropriate ARIA labels.
