import { describe, expect, it } from 'vitest'
import {
  isValidMatchPattern,
  marmotMethodRequiresMediaPermission,
  matchPattern,
  normalizeExtensionManifest,
  permissionWarnings
} from '../src/shared/extensions'
import { contentSecurityPolicy } from '../src/main/extensions/protocol'
// @ts-expect-error The extension is plain JavaScript without type declarations.
import { isMalformedMarmotRelayEventError } from '../extensions/white-noise-prototype/wasm-relay.js'

const npub = 'npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqhs2n3v'

describe('extension match patterns', () => {
  it('matches web and ncc patterns', () => {
    expect(matchPattern('https://example.com/*', 'https://example.com/a?b=1')).toBe(true)
    expect(matchPattern('*://*.example.com/*', 'https://a.example.com/x')).toBe(true)
    expect(matchPattern('*://*.example.com/*', 'https://example.com/x')).toBe(true)
    expect(matchPattern('*://*.example.com/*', 'https://notexample.com/x')).toBe(false)
    expect(matchPattern('http://example.com/*', 'https://example.com/x')).toBe(false)
    expect(matchPattern('ncc://*/*', `ncc://${npub}/web/page`)).toBe(true)
    expect(matchPattern(`ncc://${npub}/web/*`, `ncc://${npub}/web/page`)).toBe(true)
    expect(matchPattern(`ncc://${npub}/web/*`, `ncc://${npub}/other/page`)).toBe(false)
    expect(matchPattern('ncc://*/web/*', `ncc://${npub}/web/page`)).toBe(true)
  })

  it('does not let the wildcard scheme match ncc URLs', () => {
    expect(matchPattern('*://*/*', `ncc://${npub}/web/`)).toBe(false)
  })

  it('rejects malformed patterns', () => {
    expect(isValidMatchPattern('https://example.com')).toBe(false)
    expect(isValidMatchPattern('ncc://not-a-pubkey/*')).toBe(false)
    expect(isValidMatchPattern('ftp://example.com/*')).toBe(false)
    expect(isValidMatchPattern('<all_urls>')).toBe(true)
  })
})

describe('manifest normalization', () => {
  it('requires media permission only when a group is created with an image', () => {
    expect(marmotMethodRequiresMediaPermission('marmot.create_group', {})).toBe(false)
    expect(marmotMethodRequiresMediaPermission('marmot.create_group', { initial_image: null })).toBe(false)
    expect(marmotMethodRequiresMediaPermission('marmot.create_group', { initial_image: {} })).toBe(true)
    expect(marmotMethodRequiresMediaPermission('marmot.update_group_image', {})).toBe(true)
    expect(marmotMethodRequiresMediaPermission('marmot.upload_media', {})).toBe(true)
    expect(marmotMethodRequiresMediaPermission('marmot.create_poll', { initial_image: {} })).toBe(false)
  })

  it('ignores malformed relay events without hiding engine or storage failures', () => {
    expect(isMalformedMarmotRelayEventError(new Error('malformed Nostr event: invalid h tag'))).toBe(true)
    expect(isMalformedMarmotRelayEventError(new Error('storage write failed'))).toBe(false)
    expect(isMalformedMarmotRelayEventError('malformed Nostr event: invalid h tag')).toBe(false)
  })

  it('normalizes an MV3 manifest and warns about unsupported permissions', () => {
    const result = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'Test',
      version: '1.2.3',
      description: 'A test',
      permissions: ['storage', 'webRequest', 'nostr:sign'],
      host_permissions: ['https://example.com/*'],
      background: { service_worker: 'background.js', type: 'module' },
      content_scripts: [
        {
          matches: ['ncc://*/*'],
          js: ['content.js'],
          css: ['content.css'],
          run_at: 'document_start'
        }
      ],
      action: { default_title: 'Test', default_popup: 'popup.html' },
      options_page: 'options.html',
      icons: { '128': 'icon.png' }
    })
    expect(result.manifest.name).toBe('Test')
    expect(result.manifest.permissions).toEqual(['storage', 'nostr:sign'])
    expect(result.manifest.content_scripts[0].run_at).toBe('document_start')
    expect(result.manifest.options_page).toBe('options.html')
    expect(result.warnings.join(' ')).toContain('webRequest')
    expect(permissionWarnings(result.manifest)).toContain('Read and change data on https://example.com/*')
  })

  it('preserves only the declared WebAssembly CSP allowance in the host policy', () => {
    const manifest = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'Wasm test',
      version: '1.0.0',
      content_security_policy: {
        extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
      }
    }).manifest
    const csp = contentSecurityPolicy(manifest)
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(csp).not.toContain("'unsafe-eval'")
    expect(csp).not.toContain("object-src 'self'")
    expect(csp).toContain("object-src 'none'")

    const untrustedManifest = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'No wasm test',
      version: '1.0.0',
      content_security_policy: {
        extension_pages: "script-src 'self' 'unsafe-eval' https://attacker.invalid;"
      }
    }).manifest
    const untrustedCsp = contentSecurityPolicy(untrustedManifest)
    expect(untrustedCsp).toContain("script-src 'self'")
    expect(untrustedCsp).not.toContain('wasm-unsafe-eval')
    expect(untrustedCsp).not.toContain('attacker.invalid')
    expect(untrustedCsp).not.toContain("'unsafe-eval'")
  })

  it('keeps the permissioned NCC contacts API available to extensions', () => {
    const result = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'Contacts test',
      version: '1.0.0',
      permissions: ['contacts:read']
    })
    expect(result.manifest.permissions).toContain('contacts:read')
    expect(result.warnings).not.toContain('Permission "contacts:read" is not supported and will be ignored.')
    expect(permissionWarnings(result.manifest)).toContain('Read the active profile’s public contact list')
  })

  it('exposes the bounded larger-local-storage permission in install review', () => {
    const result = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'Large storage test',
      version: '1.0.0',
      permissions: ['storage', 'storage:large']
    })
    expect(result.manifest.permissions).toContain('storage:large')
    expect(result.warnings).not.toContain('Permission "storage:large" is not supported and will be ignored.')
    expect(permissionWarnings(result.manifest)).toContain('Store up to 128 MB of local data')
  })

  it('rejects MV2 and traversal paths', () => {
    expect(() =>
      normalizeExtensionManifest({ manifest_version: 2, name: 'x', version: '1' })
    ).toThrow(/Manifest V2/)
    expect(() =>
      normalizeExtensionManifest({
        manifest_version: 3,
        name: 'x',
        version: '1',
        content_scripts: [{ matches: ['ncc://*/*'], js: ['../evil.js'] }]
      })
    ).toThrow(/relative|\.\./)
  })

  it('requires valid match patterns and at least one script', () => {
    expect(() =>
      normalizeExtensionManifest({
        manifest_version: 3,
        name: 'x',
        version: '1',
        content_scripts: [{ matches: ['https://example.com'], js: ['a.js'] }]
      })
    ).toThrow(/invalid match pattern/)
    expect(() =>
      normalizeExtensionManifest({
        manifest_version: 3,
        name: 'x',
        version: '1',
        content_scripts: [{ matches: ['ncc://*/*'] }]
      })
    ).toThrow(/needs js or css/)
  })

  it('treats all_frames as a warning', () => {
    const result = normalizeExtensionManifest({
      manifest_version: 3,
      name: 'x',
      version: '1',
      content_scripts: [{ matches: ['https://example.com/*'], js: ['a.js'], all_frames: true }]
    })
    expect(result.manifest.content_scripts[0].all_frames).toBe(false)
    expect(result.warnings.join(' ')).toContain('all_frames')
  })
})
