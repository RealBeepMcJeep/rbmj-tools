import * as openpgp from 'openpgp';
import { isWebAssemblyAvailable } from './wasmSupport';

export interface GpgKeySummary {
  isPrivate: boolean;
  isDecrypted: boolean;
  primaryUserId: string;
  userIds: string[];
  fingerprint: string;
  keyId: string;
  algorithm: string;
  created: string;
  expires: string;
  expired: boolean;
}

export async function inspectArmoredKey(armoredKey: string): Promise<GpgKeySummary> {
  const trimmed = armoredKey.trim();
  if (!trimmed) {
    throw new Error('Paste an armored PGP key.');
  }

  const key = await openpgp.readKey({ armoredKey: trimmed });
  const isPrivate = key.isPrivate();
  const isDecrypted = isPrivate ? (key as openpgp.PrivateKey).isDecrypted() : true;

  let primaryUserId = '(No User ID)';
  try {
    const primary = await key.getPrimaryUser();
    primaryUserId = primary.user.userID?.userID || '(No User ID)';
  } catch {
    const ids = key.getUserIDs();
    if (ids.length > 0) primaryUserId = ids[0];
  }

  const userIds = key.getUserIDs();
  const fingerprint = key.getFingerprint().toUpperCase().replace(/(.{4})/g, '$1 ').trim();
  const keyId = key.getKeyID().toHex().toUpperCase();
  const algoInfo = key.getAlgorithmInfo();
  const algorithm = algoInfo.bits
    ? `${algoInfo.algorithm} (${algoInfo.bits}-bit)`
    : algoInfo.curve
      ? `${algoInfo.algorithm} (${algoInfo.curve})`
      : String(algoInfo.algorithm);

  const createdDate = key.getCreationTime();
  const created = createdDate.toISOString().slice(0, 10);

  let expires = 'Never';
  let expired = false;
  try {
    const exp = await key.getExpirationTime();
    if (exp === Infinity || exp === null) {
      expires = 'Never';
    } else if (exp instanceof Date) {
      expires = exp.toISOString().slice(0, 10);
      expired = exp.getTime() < Date.now();
    }
  } catch {
    expires = 'Unknown';
  }

  return {
    isPrivate,
    isDecrypted,
    primaryUserId,
    userIds,
    fingerprint,
    keyId,
    algorithm,
    created,
    expires,
    expired,
  };
}

export async function gpgEncryptMessage(
  armoredPublicKey: string,
  plaintext: string,
): Promise<string> {
  const publicKey = await openpgp.readKey({ armoredKey: armoredPublicKey.trim() });
  const message = await openpgp.createMessage({ text: plaintext });
  const encrypted = await openpgp.encrypt({
    message,
    encryptionKeys: publicKey,
  });
  return String(encrypted);
}

export async function gpgSignMessage(
  armoredPrivateKey: string,
  plaintext: string,
  opts: { passphrase?: string; detached?: boolean } = {},
): Promise<string> {
  let privateKey = await openpgp.readPrivateKey({ armoredKey: armoredPrivateKey.trim() });
  if (!privateKey.isDecrypted()) {
    if (!opts.passphrase) {
      throw new Error('This private key is encrypted. Enter its passphrase to sign.');
    }
    try {
      privateKey = await openpgp.decryptKey({
        privateKey,
        passphrase: opts.passphrase,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isWebAssemblyAvailable() && /WebAssembly/i.test(msg)) {
        throw new Error(
          'This private key uses Argon2 key derivation, which requires WebAssembly (currently disabled in your browser). Enable WebAssembly (for example, javascript.options.wasm = true in Firefox about:config) or use a non-Argon2 private key.',
        );
      }
      throw err;
    }
  }

  if (opts.detached) {
    const message = await openpgp.createMessage({ text: plaintext });
    const sig = await openpgp.sign({
      message,
      signingKeys: privateKey,
      detached: true,
    });
    return String(sig);
  }

  const cleartextMessage = await openpgp.createCleartextMessage({ text: plaintext });
  const signed = await openpgp.sign({
    message: cleartextMessage,
    signingKeys: privateKey,
  });
  return String(signed);
}
