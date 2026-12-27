import { Hono } from 'hono'
import type { AppEnv } from '../env.ts'
import { getRanks } from '../lib/ranking.ts'
import { currentUser } from '../lib/session.ts'
import { render } from '../views/layout.tsx'
import { External, PageHeader, number, xUrl } from '../views/parts.tsx'

export const ranks = new Hono<AppEnv>()

ranks.get('/', async (c) => {
  const rows = await getRanks(c.env.DB, 50)
  return render(
    c,
    <>
      <PageHeader title="貢献度ランキング" />
      <table class="table table-striped table-bordered table-hover">
        <tbody>
          {rows.map((row) => (
            <tr class={row.user_id === currentUser(c).id ? 'table-success' : ''}>
              <td class="text-end">{row.rank}</td>
              <td>
                <External href={xUrl(row.screen_name)}>
                  {row.name} (@{row.screen_name})
                </External>
              </td>
              <td>{number(row.point)}pt</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>,
  )
})
