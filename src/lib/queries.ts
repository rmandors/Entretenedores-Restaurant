import { asNumber, todayISO } from '@/lib/format.ts'
import { compareProteins } from '@/lib/proteins.ts'
import { rpc } from '@/lib/rpc.ts'
import { supabase } from '@/lib/supabase.ts'
import type { DailyInventory, DiningTable, PriceRule, Product, Protein, Settings } from '@/lib/types.ts'

export async function fetchProducts() {
  const { data, error } = await supabase.from('products').select('*').eq('active', true).order('sort_order')
  if (error) throw new Error(error.message)
  return (data ?? []) as Product[]
}

export async function fetchPriceRules() {
  const { data, error } = await supabase.from('price_rules').select('*')
  if (error) throw new Error(error.message)
  return ((data ?? []) as PriceRule[]).map((row) => ({ ...row, unit_price: asNumber(row.unit_price) }))
}

export async function fetchSettings() {
  const { data, error } = await supabase.from('settings').select('*').eq('id', 1).single()
  if (error) throw new Error(error.message)
  const row = data as Settings
  return {
    ...row,
    takeaway_surcharge: asNumber(row.takeaway_surcharge),
    kitchen_green_minutes: asNumber(row.kitchen_green_minutes),
    kitchen_yellow_minutes: asNumber(row.kitchen_yellow_minutes),
    low_stock_threshold: asNumber(row.low_stock_threshold),
  }
}

export async function fetchProteins(activeOnly = true) {
  let query = supabase.from('proteins').select('*').order('sort_order')
  if (activeOnly) query = query.eq('active', true)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return ((data ?? []) as Protein[]).sort(compareProteins)
}

export async function fetchTables() {
  const { data, error } = await supabase.from('dining_tables').select('*').eq('active', true).lte('number', 20).order('number')
  if (error) throw new Error(error.message)
  return (data ?? []) as DiningTable[]
}

export async function fetchDailyInventory(date = todayISO()) {
  const raw = await rpc<DailyInventory[] | string>('list_daily_inventory', { p_date: date })
  const rows = typeof raw === 'string' ? (JSON.parse(raw) as DailyInventory[]) : (raw ?? [])
  return rows.map((row) => ({
    ...row,
    initial_qty: asNumber(row.initial_qty),
    remaining_qty: asNumber(row.remaining_qty),
  }))
}
