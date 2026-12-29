import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SignUpView } from '@/components/AuthPages'
import { getDb } from '@/db'
import { getSessionUser } from '@/lib/auth-service'
import { SESSION_COOKIE } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function SignUpPage() {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE)?.value
  if (token) {
    const sess = await getSessionUser(getDb(), token).catch(() => null)
    if (sess) redirect('/app')
  }
  return <SignUpView />
}
