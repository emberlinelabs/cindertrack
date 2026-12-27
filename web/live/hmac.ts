// SHA-256 by FIPS 180-4 and HMAC by RFC 2104. The browser's own answers later, which an address in the middle of a drawing cannot wait for, and it is
// not there at all on a plain http address.

const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every((prime) => n % prime !== 0)) primes.push(n);
/** The first 32 bits behind the point. */
const behind = (root: number) => ((root % 1) * 2 ** 32) | 0;
const steps = primes.map((prime) => behind(Math.cbrt(prime)));
const begin = primes.slice(0, 8).map((prime) => behind(Math.sqrt(prime)));

const turned = (word: number, by: number) => (word >>> by) | (word << (32 - by));

function sha256(message: Uint8Array): Uint8Array {
  const whole = new Uint8Array(Math.ceil((message.length + 9) / 64) * 64);
  whole.set(message);
  whole[message.length] = 0x80;
  const view = new DataView(whole.buffer);
  view.setBigUint64(whole.length - 8, BigInt(message.length) * 8n);

  const sum = [...begin];
  const words = new Int32Array(64);
  for (let block = 0; block < whole.length; block += 64) {
    for (let n = 0; n < 64; n++) {
      if (n < 16) {
        words[n] = view.getInt32(block + n * 4);
        continue;
      }
      const [far, near] = [words[n - 15]!, words[n - 2]!];
      const small = turned(far, 7) ^ turned(far, 18) ^ (far >>> 3);
      const large = turned(near, 17) ^ turned(near, 19) ^ (near >>> 10);
      words[n] = words[n - 16]! + small + words[n - 7]! + large;
    }
    let [a, b, c, d, e, f, g, h] = sum as [number, number, number, number, number, number, number, number];
    for (let n = 0; n < 64; n++) {
      const chosen = (e & f) ^ (~e & g);
      const first = (h + (turned(e, 6) ^ turned(e, 11) ^ turned(e, 25)) + chosen + steps[n]! + words[n]!) | 0;
      const most = (a & b) ^ (a & c) ^ (b & c);
      const second = ((turned(a, 2) ^ turned(a, 13) ^ turned(a, 22)) + most) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + first) | 0, c, b, a, (first + second) | 0];
    }
    for (const [n, word] of [a, b, c, d, e, f, g, h].entries()) sum[n] = (sum[n]! + word) | 0;
  }
  const result = new DataView(new ArrayBuffer(32));
  for (const [n, word] of sum.entries()) result.setInt32(n * 4, word);
  return new Uint8Array(result.buffer);
}

/** In hex. Both are taken as UTF-8. */
export function hmac(key: string, text: string): string {
  const utf8 = new TextEncoder();
  const given = utf8.encode(key);
  const padded = new Uint8Array(64);
  padded.set(given.length > 64 ? sha256(given) : given);
  const over = (pad: number, message: Uint8Array) => sha256(new Uint8Array([...padded.map((byte) => byte ^ pad), ...message]));
  return [...over(0x5c, over(0x36, utf8.encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
