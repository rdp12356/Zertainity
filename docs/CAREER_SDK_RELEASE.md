# Career SDK release gate

The v0.1.0 candidate is not a published npm release. SDK CI generates an install-tested tarball and SHA-256 digest as a temporary GitHub Actions artifact. This artifact is for review and is not proof of registry publication.

## Required before public registry release

1. Record approval of the SDK copyright and Apache-2.0 scope from relevant rights holders.
2. Review the scoped PR, package contents and the SDK CI results. Resolve repository-wide security gates rather than bypassing them. Investigate historical secret-scan findings privately; revoke/rotate any confirmed compromised credentials before considering a coordinated history cleanup. Review dependency audit findings and verify compatible fixes with the full test suite.
3. Merge through the normal protected-branch review process.
4. Confirm ownership of the npm scope @zertainity and enable account MFA. In packages/career-sdk run npm test, npm run lint, npm run build, and npm pack --dry-run. Inspect the resulting package.
5. Publish v0.1.0 only from the reviewed source using an authorized npm account. For a first interactive release, run npm login, verify the intended identity with npm whoami, and run npm publish --access public. Follow npm's current publishing and MFA requirements. Never commit registry credentials.
6. Verify npm view @zertainity/career-sdk@0.1.0 version license dist.integrity, then test a clean install. Record the public registry URL and integrity. Configure trusted publishing for subsequent releases using npm's official documentation and a protected release environment; do not enable automatic publishing before configuring and reviewing it.
7. Update the changelog with the actual release date, document usage and invite feedback. Publish no inflated usage figures or unsupported eligibility claims.

## Evidence for external adoption

Track real registry downloads, downstream dependents and unique independent contributors with substantive merged PRs, in the windows required by the relevant programme. Record evidence sources and dates; unavailable values remain unknown. An SDK build, artifact or published package alone does not establish substantial ecosystem impact.
