import { describe, expect, it } from 'vitest'
import {
  assertAllowed,
  classifyAddress,
  PolicyError,
  validateBaseUrl
} from '../src/main/security/network-policy'

describe('Network destination policy', () => {
  it('classifies IPv4 and IPv6 ranges accurately', () => {
    expect(classifyAddress('127.0.0.1')).toBe('loopback')
    expect(classifyAddress('::1')).toBe('loopback')
    expect(classifyAddress('::ffff:127.0.0.1')).toBe('loopback')

    expect(classifyAddress('192.168.1.42')).toBe('lan')
    expect(classifyAddress('10.0.0.8')).toBe('lan')
    expect(classifyAddress('172.20.0.5')).toBe('lan')
    expect(classifyAddress('fd00::1234')).toBe('lan')

    // Cloud metadata / link-local / unspecified / multicast must always be blocked
    expect(classifyAddress('169.254.169.254')).toBe('blocked')
    expect(classifyAddress('fe80::1')).toBe('blocked')
    expect(classifyAddress('0.0.0.0')).toBe('blocked')
    expect(classifyAddress('224.0.0.1')).toBe('blocked')

    expect(classifyAddress('8.8.8.8')).toBe('public')
    expect(classifyAddress('2606:4700:4700::1111')).toBe('public')
  })

  it('enforces localOnlyMode and allowLanEndpoints while permitting both HTTP and HTTPS public endpoints', () => {
    // Link-local is always blocked
    expect(() =>
      assertAllowed(
        'blocked',
        { protocol: 'http:', hostname: '169.254.169.254', address: '169.254.169.254' },
        { localOnlyMode: false, allowLanEndpoints: true }
      )
    ).toThrow(PolicyError)

    // Public blocked in local-only mode
    expect(() =>
      assertAllowed(
        'public',
        { protocol: 'https:', hostname: 'api.openai.com', address: '104.18.7.192' },
        { localOnlyMode: true, allowLanEndpoints: true }
      )
    ).toThrow(/Local-only mode/)

    // Plain HTTP to public is allowed when localOnlyMode is false
    expect(() =>
      assertAllowed(
        'public',
        { protocol: 'http:', hostname: 'example.com', address: '93.184.216.34' },
        { localOnlyMode: false, allowLanEndpoints: true }
      )
    ).not.toThrow()

    // HTTPS to public succeeds when localOnlyMode is false
    expect(() =>
      assertAllowed(
        'public',
        { protocol: 'https:', hostname: 'api.openai.com', address: '104.18.7.192' },
        { localOnlyMode: false, allowLanEndpoints: true }
      )
    ).not.toThrow()

    // LAN respects allowLanEndpoints
    expect(() =>
      assertAllowed(
        'lan',
        { protocol: 'http:', hostname: '192.168.1.50', address: '192.168.1.50' },
        { localOnlyMode: true, allowLanEndpoints: false }
      )
    ).toThrow(/local network/)

    expect(() =>
      assertAllowed(
        'lan',
        { protocol: 'http:', hostname: '192.168.1.50', address: '192.168.1.50' },
        { localOnlyMode: true, allowLanEndpoints: true }
      )
    ).not.toThrow()
  })

  it('validates and normalizes provider base URLs', () => {
    expect(validateBaseUrl(' http://127.0.0.1:11434/ ')).toBe('http://127.0.0.1:11434')
    expect(() => validateBaseUrl('ftp://127.0.0.1')).toThrow(PolicyError)
    expect(() => validateBaseUrl('https://user:pass@api.example.com/v1')).toThrow(PolicyError)
    expect(() => validateBaseUrl('https://api.example.com/v1?key=secret')).toThrow(PolicyError)
  })
})
