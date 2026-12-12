# Open-source component roadmap (proposal)

Zertainity is currently source-available under a proprietary license. The draft implementation is in `packages/career-sdk/`; only that directory is proposed for Apache-2.0 distribution. The application remains proprietary. Review the PR and confirm rights before merging or publishing.

## Proposed scope

Evaluate a standalone TypeScript career-interest scoring toolkit that can be used independently of the hosted application. Candidate functionality: pure RIASEC score aggregation, deterministic tie handling, input validation, and synthetic example assessments. Confirm exact boundaries, provenance and tests before extracting any existing code.

Keep hosted administration, authentication, proprietary career/exam catalogs, trademarks, student records and production configuration out of the proposed package. Obtain approval from all relevant copyright holders before applying an OSI-approved license (MIT or Apache-2.0 are candidates). Review third-party notices and data rights; do not copy material whose redistribution rights are uncertain.

## Release acceptance criteria

- [ ] Maintainers approve the exact scope and license, and record copyright permissions.
- [ ] Isolated package has a documented API, no service credentials and no dependency on a production database.
- [ ] Synthetic examples and unit tests cover scoring, validation, ties, empty input and invalid values.
- [ ] Clean installation, type-check, lint, tests, and build pass in CI.
- [ ] Package includes license, third-party notices where applicable, README, contribution guidelines, and changelog.
- [ ] Review package contents before publishing; publish only an approved, useful release.
- [ ] Document integration examples for education projects and invite independent feedback.

## Independent contributions

Invite contributors interested in assessment tooling, localization, accessibility, documentation or testing. Use scoped issues with acceptance criteria. Review each PR for substantive benefit, tests and provenance. Maintain an honest record of distinct external authors whose work was merged. Do not use bot accounts, engagement exchanges, or manufactured activity.

## Evidence to track

Record released versions, actual downstream users, registry download counts if published, independent merged contributions in a rolling 12-month period, and verified ecosystem feedback. Record unavailable metrics as unknown, not zero or estimated. No eligibility or adoption claim should be made without evidence.

## Ownership and privacy

The existing application remains proprietary; the proposed license exception is limited to `packages/career-sdk/`. Any proposed open-source module must be independently reusable without exposing student data or production configuration. The public repository is not a place to share private support requests, personal data, or security reports.
