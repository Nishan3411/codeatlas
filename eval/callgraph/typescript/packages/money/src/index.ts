export function format(cents: number): string {
  return `${pad(cents)} EUR`; // -> packages/money/src/index.ts::pad
}

const pad = (n: number) => n.toFixed(2); // -> external

export default class Money {
  constructor(readonly cents: number) {}
  static zero() {
    return new Money(0); // -> packages/money/src/index.ts::Money
  }
  plus(other: Money) {
    return new Money(this.cents + other.cents); // -> packages/money/src/index.ts::Money
  }
}
