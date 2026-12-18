const calendarDate = new Intl.DateTimeFormat('he-IL', {
  dateStyle: 'long',
  timeZone: 'Asia/Jerusalem',
});

export function cohortCaptureDate(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  )
    return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  const canonical = value.length === 20 ? value.replace(/Z$/, '.000Z') : value;
  if (date.toISOString() !== canonical) return undefined;
  return { datetime: value, text: calendarDate.format(date) };
}
