export type Rank = { rank: number; point: number; user_id: number; name: string | null; screen_name: string }

/** クレジット情報の更新回数による貢献度ランキング。同点は同順位 */
export async function getRanks(db: D1Database, limit: number): Promise<Rank[]> {
  const { results } = await db.prepare(
    `SELECT RANK() OVER (ORDER BY l.point DESC) AS rank, l.point, u.id AS user_id, u.name, u.screen_name
       FROM (SELECT user_id, COUNT(*) AS point FROM credit_logs GROUP BY user_id) l JOIN users u ON u.id = l.user_id
      ORDER BY l.point DESC, u.id LIMIT ?`,
  ).bind(limit).all<Rank>()
  return results
}
