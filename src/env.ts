import type { Context } from 'hono'

export type Bindings = {
  DB: D1Database
  X_CLIENT_ID?: string
  X_CLIENT_SECRET?: string
  /** ローカル開発用。lib/session.tsではなくroutes/auth.tsxでlocalhost限定にしている */
  DEV_LOGIN_UID?: string
}
export type User = { id: number; uid: string; screen_name: string; name: string | null; is_admin: number; is_ban: number }
export type AppEnv = { Bindings: Bindings; Variables: { user: User | null } }
export type Ctx = Context<AppEnv>
