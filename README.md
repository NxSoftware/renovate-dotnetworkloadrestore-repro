# Nested MAUI project: `dotnetWorkloadRestore` reproduction

Renovate's NuGet artifact updater runs `dotnet workload restore` from the
repository root without specifying a project or solution. This repository has
solutions in `api/` and `maui/`, but none at the root, so workload restore fails
before the project-specific package restore can regenerate the lock file.

## Fixture

- `maui/app/app.csproj`: .NET 11 MAUI template, with explicit package versions and
  `RestorePackagesWithLockFile` enabled.
- `maui/app/packages.lock.json`: real lock file generated for the Android target.
- `maui/maui.slnx`: solution containing the MAUI project.
- `api/api.slnx`: separate API solution, illustrating the monorepo layout.
- `renovate.json`: enables `dotnetWorkloadRestore` only for `maui/**` updates.

The lock file is important: without an existing lock file, Renovate skips this
artifact updater and the error does not reproduce. An eligible dependency update
is also required. The local reproduction below simulates updating
`Microsoft.Extensions.Logging.Debug` from `11.0.0` to `11.0.1`.

## Reproduce locally without GitHub

Prerequisites:

- Node.js supported by Renovate 44.262.1 (`^24.11.0` or `^26.13.0`).
- Git and npm on `PATH`.
- .NET SDK 11.0.100 installed in a user-writable directory and selected on `PATH`.
  A protected SDK installation may fail with a permissions error instead.

```sh
npm install --global renovate@44.262.1

# If the writable SDK is installed at ~/.dotnet:
export DOTNET_ROOT="$HOME/.dotnet"
export PATH="$DOTNET_ROOT:$PATH"

LOG_LEVEL=debug node scripts/reproduce.mjs
```

`scripts/reproduce.mjs` directly invokes the **installed Renovate artifact
updater**, not a mock or a replacement for its workload command. It uses internal
APIs pinned to Renovate 44.262.1 because the public `--platform=local` CLI stops
after extraction/lookup and cannot run artifact updates.

The script copies the fixtures into a disposable local Git repository, simulates
the package update, invokes `nuget.updateArtifacts`, and asserts the resulting
artifact error. It does not modify the source fixtures, push branches, create PRs,
or require a GitHub token. The disposable checkout/cache is retained for inspection
and its path is printed. `TMPDIR` controls the temporary-directory location.

If Renovate is not installed globally, set `RENOVATE_INSTALL_DIR` to the directory
containing the installed Renovate package's `package.json` and `dist/` directory.

### Observed result

Verified with Renovate **44.262.1**, Node **26.13.0**, and .NET SDK **11.0.100**
on macOS, using a user-writable SDK:

```text
command: dotnet workload restore --configfile <cache>/nuget/nuget.config
cwd: <disposable checkout root>

artifactError:
  fileName: maui/app/packages.lock.json
  stderr: Couldn't find a project. Ensure that a project exists in
          <disposable checkout root>, or pass the path to the project using --project.

Reproduced with Renovate 44.262.1: workload restore cannot find the nested project.
```

The script exits successfully only if it observes this specific error. A missing
lock file, permissions failure, or successful restore fails the assertion.

### Expected behavior

Workload restore should receive the applicable nested project path, e.g.:

```sh
dotnet workload restore maui/app/app.csproj --configfile <nuget.config>
```

Renovate already passes the project path to its following `dotnet restore`.
Installing the workloads may require substantial downloads; the reproducer does
not attempt to install them because project discovery fails first.

## Run through the normal GitHub CLI flow after publishing

Commit the fixtures (including `packages.lock.json`) and publish this repository,
then run against its real owner/repository name:

```sh
RENOVATE_TOKEN="$(gh auth token)" LOG_LEVEL=debug renovate \
  --platform=github \
  --dry-run=full \
  --binary-source=global \
  --onboarding=false \
  --include-paths='maui/**' \
  OWNER/REPOSITORY
```

This command reads the **published** config/files, not uncommitted local changes.
Keep `--dry-run=full` to prevent remote writes. Inspect `artifactErrors`, rather
than relying on `result: "done"` or the process exit code. This flow additionally
depends on an update being eligible under the configured release-age rules.

## Regenerate the baseline lock file (optional)

With SDK 11.0.100 and its `maui-android` workload already installed:

```sh
dotnet restore maui/app/app.csproj \
  -p:TargetFrameworks=net11.0-android --force-evaluate
```

The Android override avoids requiring Apple workloads to generate the baseline
on macOS. The original template's platform-dependent targets are retained. The
reported failure occurs before those target-specific workloads are evaluated.
