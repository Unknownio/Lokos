import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { LandingPage } from '@/components/LandingPage'
import { getDb } from '@/db'
import { getSessionUser } from '@/lib/auth-service'
import { SESSION_COOKIE } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function HomePage({
  searchParams
}: {
  searchParams: Promise<{ preview?: string }>
}) {
  const params = await searchParams
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE)?.value

  let signedInUsername: string | null = null
  if (token) {
    const sess = await getSessionUser(getDb(), token).catch(() => null)
    if (sess) {
      if (params.preview !== '1') {
        redirect('/app')
      }
      signedInUsername = sess.user.username
    }
  }

  return <LandingPage signedInUsername={signedInUsername} />
}
