import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Lokos — AI Platform',
    short_name: 'Lokos',
    description:
      'One workspace. Every AI model. Connect cloud and local models with private encrypted sync.',
    start_url: '/app',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0D0F12',
    theme_color: '#0D0F12',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any'
      },
      {
        src: '/icon.svg',
        sizes: '512x512',
        type: 'image/svg+xml',
        purpose: 'maskable'
      }
    ]
  }
}
