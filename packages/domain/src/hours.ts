export type Window = { weekday: number; opens: number; closes: number }

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// Convert the ready instant, not the time the user opened the checkout page.
// Adding elapsed preparation time before conversion handles daylight-saving changes.
export function isOpenAt(instant: Date, timezone: string, windows: readonly Window[]) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, p.value]))
  const today = weekdays.indexOf(parts.weekday!) + 1
  const yesterday = today === 1 ? 7 : today - 1
  const minute = Number(parts.hour) * 60 + Number(parts.minute)

  return windows.some(({ weekday, opens, closes }) => {
    // A regular window includes its opening minute and excludes its closing minute.
    if (opens < closes) return weekday === today && opens <= minute && minute < closes
    // Friday 18:00–02:00 covers late Friday AND early Saturday.
    return (weekday === today && minute >= opens) || (weekday === yesterday && minute < closes)
  })
}
