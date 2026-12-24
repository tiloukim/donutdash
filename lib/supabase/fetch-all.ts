// Supabase (PostgREST) returns at most 1,000 rows per request, silently.
// Any read whose rows are summed, counted or exported as "the whole set"
// must page through them, or a busy shop's totals quietly stop at 1,000.
//
// Usage — pass a function that builds a FRESH query for each page, ordered
// by a unique column so pages neither overlap nor skip rows:
//
//   const rows = await fetchAllRows<Row>((from, to) =>
//     svc.from('dd_orders').select('id, total').eq('shop_id', id)
//       .order('id').range(from, to))

export const PAGE_SIZE = 1000
const MAX_TOTAL_ROWS = 200_000

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

export async function fetchAllRows<T>(page: (from: number, to: number) => PageResult<T>): Promise<T[]> {
  const out: T[] = []
  for (let start = 0; start < MAX_TOTAL_ROWS; start += PAGE_SIZE) {
    const { data, error } = await page(start, start + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE_SIZE) return out
  }
  throw new Error(`fetchAllRows: more than ${MAX_TOTAL_ROWS} rows; narrow the query`)
}

// `.in(col, ids)` puts every id in the URL; a few hundred UUIDs is fine,
// thousands overflow it. Runs the query per chunk and concatenates.
export async function fetchInChunks<T, K>(ids: K[], run: (chunk: K[]) => Promise<T[]>, size = 200): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += size) out.push(...await run(ids.slice(i, i + size)))
  return out
}

// Keyset paging for tables still being written to while we read: each page
// starts after the last id seen, so a row inserted mid-read can't shift
// another across a page boundary (counted twice or skipped), and late pages
// cost the same as early ones. `page(afterId)` must filter
// `.gt('id', afterId)` when afterId is set, order by id, and limit PAGE_SIZE.
export async function fetchAllByKeyset<T extends { id: string }>(page: (afterId: string | null) => PageResult<T>): Promise<T[]> {
  const out: T[] = []
  let after: string | null = null
  while (out.length < MAX_TOTAL_ROWS) {
    const { data, error } = await page(after)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE_SIZE) return out
    after = rows[rows.length - 1].id
  }
  throw new Error(`fetchAllByKeyset: more than ${MAX_TOTAL_ROWS} rows; narrow the query`)
}
