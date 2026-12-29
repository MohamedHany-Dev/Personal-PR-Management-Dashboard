/** A number with its noun, such as "1 repository" or "3 repositories". */
export function count(amount: number, one: string, many = `${one}s`): string {
  return `${amount} ${amount === 1 ? one : many}`;
}
