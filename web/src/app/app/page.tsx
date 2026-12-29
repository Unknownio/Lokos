import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { LokosCloudApp } from '@/components/LokosCloudApp'
import { getDb } from '@/db'
import { getSessionUser } from '@/lib/auth-service'
import { SESSION_COOKIE } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function ProtectedWorkspacePage() {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE)?.value
  if (!token) {
    redirect('/signin')
  }

  const sess = await getSessionUser(getDb(), token).catch(() => null)
  if (!sess) {
    redirect('/signin?reason=expired')
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden">
      <LokosCloudApp initialUser={sess.user} />
    </div>
  )
}
