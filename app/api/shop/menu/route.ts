import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'

async function getShop() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return null

  const shop = await getActiveShop(svc, ddUser.id)
  return shop ? { shop, svc } : null
}

const DELETED_PREFIX = '[DELETED] '

export async function GET() {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Items that had to be kept for order history are renamed "[DELETED] ..."
  // (see DELETE). The owner deleted them, so the menu page must not list them.
  const { data } = await ctx.svc.from('dd_menu_items').select('*').eq('shop_id', ctx.shop.id)
    .not('name', 'like', DELETED_PREFIX + '%')
    .order('sort_order').order('name')
  return NextResponse.json(data || [])
}

export async function POST(req: Request) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const { data, error } = await ctx.svc.from('dd_menu_items').insert({ ...body, shop_id: ctx.shop.id }).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data, { status: 201 })
}

export async function PUT(req: Request) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id, ...updates } = await req.json()
  const { data, error } = await ctx.svc.from('dd_menu_items').update(updates).eq('id', id).eq('shop_id', ctx.shop.id).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function DELETE(req: Request) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await req.json()

  // Try hard delete first
  const { error } = await ctx.svc.from('dd_menu_items').delete().eq('id', id).eq('shop_id', ctx.shop.id)
  if (error) {
    // FK constraint — item has orders. Soft-delete by hiding it everywhere.
    //
    // This used to set only is_available. The online store filters on that,
    // but the POS register filters on available_for_pos, so a "deleted" item
    // stayed on the register. And because the menu page still listed it, a
    // second Delete produced "[DELETED] [DELETED] ...".
    const current = (await ctx.svc.from('dd_menu_items').select('name').eq('id', id).eq('shop_id', ctx.shop.id).single()).data?.name ?? ''
    const { error: updateErr } = await ctx.svc.from('dd_menu_items')
      .update({
        is_available: false,
        available_for_pos: false,
        available_for_online: false,
        is_featured: false,
        name: current.startsWith(DELETED_PREFIX) ? current : DELETED_PREFIX + current,
      })
      .eq('id', id).eq('shop_id', ctx.shop.id)
    if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 })
    return NextResponse.json({ success: true, note: 'Item hidden (has past orders)' })
  }
  return NextResponse.json({ success: true })
}
