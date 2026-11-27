#!/usr/bin/env node
// Writes the build's version into desktop/src-tauri/tauri.conf.json.
// CI only: git keeps 0.0.0, and a workflow run sets the tag's version (or a
// testing build's, 26.11.0+testing.20261127.12: semver build metadata) in its
// own checkout before tauri build. Major, minor and patch must fit an MSI (up
// to 255, 255 and 65535); an MSI also wants no prerelease or build part, but
// only tags reach the MSI (GitHub's builds.yml), and tags have none.
//
//   node desktop/set-version.mjs 26.11.37
//   node desktop/set-version.mjs 26.11.0+testing.20261127.12
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = process.argv[2] || '';
const m = /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,5})(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(version);
if (!m || +m[1] > 255 || +m[2] > 255 || +m[3] > 65535) {
    console.error(`set-version: "${version}" is not MAJOR.MINOR.PATCH within 255.255.65535 (then -pre, +build)`);
    process.exit(1);
}
const file = join(dirname(fileURLToPath(import.meta.url)), 'src-tauri', 'tauri.conf.json');
const conf = JSON.parse(readFileSync(file, 'utf8'));
conf.version = version;
writeFileSync(file, JSON.stringify(conf, null, 2) + '\n');
console.log(`set-version: ${file} is now ${version}`);
