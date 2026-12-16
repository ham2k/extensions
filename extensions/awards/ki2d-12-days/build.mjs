// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Builds this extension the way any third party builds one: esbuild is ours to
// bring, the preset carries the settings the sandbox requires, and everything
// `manifest.json` declares under `sharedDependencies` becomes a lookup on the
// host's single copy rather than a second copy in the bundle.
//
//   node build.mjs && npx h2kext-pack build
//
// A `ki2d-` key follows the callsign convention, so no `--force-name` here.
// The festive look's picture travels in `assets/`, which the packer carries
// from `build/assets/`.

import { cp } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'
import { buildExtension } from '@ham2k/extension-tools'

const { outDir } = await buildExtension(build, { dir: import.meta.dirname })
await cp(join(import.meta.dirname, 'assets'), join(outDir, 'assets'), { recursive: true })

console.log('built', outDir)
