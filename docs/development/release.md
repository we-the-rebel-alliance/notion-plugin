# Release

Releases are tags, not npm packages. A consumer pins the tag.

## Beta release

`v0.0.0-beta.8` is a beta release for OpenCode 2.6.7, with `capabilities.version: 2` and `tested` empty pending stock
binary qualification.

## Prepare

A release change carries one concern:

- the package version, the lockfile and the changelog section;
- any regenerated `dist/` and generated docs;
- the release metadata recorded without committing a tarball or placeholder digest.

Merge it only once CI is green.

## Cut

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`, which publishes the packed tarball,
the conformance report and `SHA256SUMS`.

## Install a released beta

A Git install does not update by itself: remove the exact tag you installed and add the next one.

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#v0.0.0-beta.8
```
