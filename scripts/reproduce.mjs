import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Invoke the real artifact updater: --platform=local stops before this phase.
const npmRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
const renovateDir = process.env.RENOVATE_INSTALL_DIR ?? path.join(npmRoot, 'renovate');
const { version } = JSON.parse(await readFile(path.join(renovateDir, 'package.json'), 'utf8'));
assert.equal(version, '44.262.1', 'Install renovate@44.262.1 or set RENOVATE_INSTALL_DIR');
const load = (name) => import(pathToFileURL(path.join(renovateDir, 'dist', name)));
const { init } = await load('logger/index.js');
await init();
const { GlobalConfig } = await load('config/global.js');
const git = await load('util/git/index.js');
const { setPlatformScmApi } = await load('modules/platform/scm.js');
const { updateArtifacts } = await load('modules/manager/nuget/artifacts.js');

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), 'renovate-workload-repro-'));
const snapshot = path.join(temp, 'snapshot');
const localDir = path.join(temp, 'checkout');
await mkdir(snapshot);
await mkdir(localDir);
for (const name of ['api', 'maui', 'renovate.json']) {
  await cp(path.join(root, name), path.join(snapshot, name), {
    recursive: true,
    filter: (source) => !['bin', 'obj'].includes(path.basename(source)),
  });
}
const runGit = (...args) => execFileSync('git', args, { cwd: snapshot, stdio: 'pipe' });
runGit('init', '-b', 'main');
runGit('add', '.');
runGit('-c', 'user.name=Reproduction', '-c', 'user.email=repro@example.invalid',
  '-c', 'commit.gpgsign=false', 'commit', '-m', 'Disposable reproduction snapshot');

GlobalConfig.set({
  localDir,
  cacheDir: path.join(temp, 'cache'),
  binarySource: 'global',
  platform: 'github',
});
setPlatformScmApi('github');
await git.initRepo({ url: snapshot, defaultBranch: 'main' });
const packageFileName = 'maui/app/app.csproj';
const original = await git.getFile(packageFileName);
assert.ok(original, 'Renovate must be able to read the nested MAUI project');

const newPackageFileContent = original.replace(
  'Include="Microsoft.Extensions.Logging.Debug" Version="11.0.0"',
  'Include="Microsoft.Extensions.Logging.Debug" Version="11.0.1"',
);
assert.notEqual(newPackageFileContent, original, 'The fixture must contain the old package version');

const repoConfig = JSON.parse(await readFile(path.join(root, 'renovate.json'), 'utf8'));
const rule = repoConfig.packageRules.find((rule) => rule.groupName === 'NuGet - MAUI');
const result = await updateArtifacts({
  packageFileName,
  newPackageFileContent,
  config: { postUpdateOptions: rule.postUpdateOptions },
  updatedDeps: [{ depName: 'Microsoft.Extensions.Logging.Debug', newVersion: '11.0.1' }],
});
console.log(JSON.stringify(result, null, 2));
assert.ok(result?.some((entry) => entry.artifactError?.stderr?.includes("Couldn't find a project")),
  'Expected the project-discovery failure, not a permissions or missing-lock-file failure');
  
console.log(`Reproduced with Renovate ${version}: workload restore cannot find the nested project.`);
console.log(`Disposable checkout and cache: ${temp}`);
