/** Authenticated encryption of small secrets at rest. `aad` binds a ciphertext to what it belongs to. */
export abstract class SecretBox {
  abstract encrypt(plaintext: string, aad: string): string;
  /** Throws when the ciphertext, the key or the aad do not match. */
  abstract decrypt(sealed: string, aad: string): string;
}

/** Seals the short-lived data carried by the linking cookie, under a key of its own. */
export abstract class LinkCookieSealer {
  abstract seal(payload: object): string;
  /** null for anything not produced by `seal` with this key. */
  abstract unseal(value: string): unknown;
}
