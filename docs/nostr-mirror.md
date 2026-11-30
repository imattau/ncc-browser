# Nostr git mirror

The canonical repository is on GitHub. A signed NIP-34 copy is published to
`relay.ngit.dev` and the other GRASP servers listed in its repository announcement:

```
nostr://npub1khf5amw8mrupe649a5mhkk3d2d8wjj06urz6kwawpftk4f68tjlstdmd3q/relay.ngit.dev/nostr-navigator
```

GitHub remains the publishing source; commits made on the mirror are merged back
into `main` hourly (see [Pulling changes from the mirror](#pulling-changes-from-the-mirror)).

Browse it at
[gitworkshop.dev](https://gitworkshop.dev/npub1khf5amw8mrupe649a5mhkk3d2d8wjj06urz6kwawpftk4f68tjlstdmd3q/relay.ngit.dev/nostr-navigator).

## Pushing changes to the mirror

`.github/workflows/nostr-mirror.yml` runs on every push to `main`, every `v*` tag, and
on demand. It:

1. Installs the pinned [ngit](https://ngit.dev/install) release and its
   `git-remote-nostr` helper.
2. Pushes GitHub `main` to `refs/heads/main` on the `nostr://` remote.
3. Pushes every tag, so release tags match GitHub.
4. Verifies the remote `main` matches the pushed commit.

The push updates the signed kind 30618 repository state and lets the GRASP servers
(`relay.ngit.dev`, `git.shakespeare.diy`, `git.nostrHub.io`) serve the same commits. A
normal ngit push already updates the servers; no separate `ngit sync` is needed.

## Pulling changes from the mirror

`.github/workflows/ngit-pull.yml` runs hourly and on demand. It fetches the
GRASP-hosted copy at
`https://relay.ngit.dev/npub1khf5amw8mrupe649a5mhkk3d2d8wjj06urz6kwawpftk4f68tjlstdmd3q/nostr-navigator.git`
and, if that has commits `main` does not, merges them on the `ngit-pull` branch,
opens a pull request and merges it with a merge commit. A conflicting merge
fails the run without pushing anything; resolve it locally:

```bash
git fetch https://relay.ngit.dev/npub1khf5amw8mrupe649a5mhkk3d2d8wjj06urz6kwawpftk4f68tjlstdmd3q/nostr-navigator.git main
git merge FETCH_HEAD
```

No secret is needed: the mirror is a plain git server, so reading it needs no
key and no `ngit` install. Set the repository variable `NGIT_REPOSITORY_URL` if
the repository moves. If branch protection blocks the bot's merge, the pull
request stays open for a maintainer.

## Required secret

Set the repository secret **`NGIT_NSEC`** to the nsec for
`npub1khf5amw8mrupe649a5mhkk3d2d8wjj06urz6kwawpftk4f68tjlstdmd3q` (the repository
owner and the identity that already owns the mirror). The workflow uses the
`NOSTR_SECRET_KEY` publisher key for npack releases, which is a different identity and
cannot update this repository.

Add it from a machine that already holds the key:

```bash
gh secret set NGIT_NSEC --repo imattau/ncc-browser
# paste the nsec when prompted
```

or through **Settings → Secrets and variables → Actions → New repository secret**.

Without the secret the workflow reports a warning and skips, so ordinary pushes stay
green. Set it once and every later push and release tag mirrors automatically.

## Releases

Release tags are mirrored with the commits they point to. The GitHub release notes are
also carried by the annotated tag object. This workflow does **not** republish release
artifacts as NIP-82 release events or upload them to Blossom; the app's own release
events are the npack ones. Publishing NIP-82 releases would be a separate pipeline with
a `.ngit/release.yaml` manifest.

## Manual run

```bash
gh workflow run nostr-mirror.yml --repo imattau/ncc-browser
gh workflow run ngit-pull.yml --repo imattau/ncc-browser
```

Check the run summary for the mirrored commit and the count of version tags.
