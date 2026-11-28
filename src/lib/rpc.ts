import { errorMessage } from '@/lib/format.ts'
import { supabase } from '@/lib/supabase.ts'

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message || errorMessage(error))
  return data as T
}
