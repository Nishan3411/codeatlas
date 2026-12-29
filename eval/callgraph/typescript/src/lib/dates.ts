export function format(d: Date) {
  return d.toISOString(); // -> external
}

export function parse(s: string) {
  return new Date(s); // -> external
}
