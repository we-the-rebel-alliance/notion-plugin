# Release

Releases are tags, not npm packages. A consumer pins the tag:
`github:we-the-rebel-alliance/notion-plugin#vX.Y.Z`.

## Prepare

A release is prepared in one pull request, `chore(release): prepare vX.Y.Z`:

- the version in `package.json` and `package-lock.json`;
- the `CHANGELOG.md` section;
- `npx plugin-kit docs` when the manifest changed.

Merge it only once CI is green.

## Cut

Only the owner decides a release. An agent never pushes a tag.

Once the release pull request is merged and `master`'s CI passed, cut it on that commit:

```sh
npx plugin-kit release 0.0.x
```

The command runs the gate and the release checks, then writes the annotated tag `v0.0.x` locally. It prints the tag it
wrote and asks for the push:

```sh
git push origin v0.0.x
```

## What the tag does

`.github/workflows/release.yml` calls the organisation's reusable plugin release, which:

1. checks that the tag is on `master` and names the version in `package.json`;
2. installs the dev tooling from the lockfile;
3. writes `conformance.json` from the committed `dist/`;
4. packs the release files: the tarball and the conformance report;
5. writes bare-filename `SHA256SUMS` and checks the files against it;
6. creates the non-draft GitHub release with those files and generated notes.

Each sum names its file by bare name, so `sha256sum -c SHA256SUMS` passes in a folder a person downloads.

A tag that names another version fails before anything is published.

## Install a release

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#vX.Y.Z
```

A Git install does not update by itself: remove the exact tag you installed and add the next one.
