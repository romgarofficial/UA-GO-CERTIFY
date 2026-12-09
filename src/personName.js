export function personName(firstName, lastName, fallback = 'Name unavailable') {
  const name = [firstName, lastName]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim();
  return name ? name.toLocaleUpperCase('en-US') : fallback;
}
