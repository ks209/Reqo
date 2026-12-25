/** A clock time to the millisecond, such as 14:03:07.120. */
export function formatTime(millis) {
  const time = new Date(millis);
  const pad = (number, size = 2) => String(number).padStart(size, '0');
  return `${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}.${pad(time.getMilliseconds(), 3)}`;
}
