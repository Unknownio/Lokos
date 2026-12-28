import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Lokos Cloud',
  description: '24/7 End-to-End Encrypted AI Workspace for Android, iPhone, and Web',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Lokos'
  },
  icons: {
    icon: '/icon.svg',
    apple: '/icon.svg'
  }
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#0b0c10'
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body className="flex h-[100dvh] flex-col overflow-hidden bg-[#0b0c10] text-gray-100">
        {children}
      </body>
    </html>
  )
}
