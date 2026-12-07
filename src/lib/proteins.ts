export function isOtrosProtein(name: string) {
  return name.trim().toLocaleLowerCase('es') === 'otros'
}

export function compareProteins(
  a: { name: string; sort_order: number },
  b: { name: string; sort_order: number },
) {
  const rank = Number(isOtrosProtein(a.name)) - Number(isOtrosProtein(b.name))
  if (rank !== 0) return rank
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
  return a.name.localeCompare(b.name, 'es')
}
